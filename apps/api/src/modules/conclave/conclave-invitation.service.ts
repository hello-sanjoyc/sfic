import type { DatabasePool } from "../admin/admin.service.js";
import type { ShortlistScope } from "./conclave-shortlist.service.js";

export type ConclaveInvitationMode = "test" | "real";
export type ConclaveInvitationStatus = {
    applicationNumbers: string[];
    deliveryMode: ConclaveInvitationMode;
    deliveredCount: number;
    notDeliveredCount: number;
    recipient: string | null;
    selectedCount: number;
    sentAt: Date;
};

const locationColumn = (scope: ShortlistScope) => scope === "state" ? "state_id" : "district_id";

export async function getConclaveInvitationMode(pg: DatabasePool): Promise<ConclaveInvitationMode> {
    const result = await pg.query<{ setting_value: string }>(
        `SELECT setting_value FROM public.app_settings
         WHERE setting_key = 'SEND_INVITATION_CONCLAVE_EMAIL' AND is_active = TRUE`,
    );
    return result.rows[0]?.setting_value.trim().toLowerCase() === "true" ? "real" : "test";
}

export async function getConclaveInvitationStatus(
    pg: DatabasePool, scope: ShortlistScope, scopeId: number,
): Promise<ConclaveInvitationStatus | null> {
    const latest = await pg.query<{ id: string; delivery_mode: ConclaveInvitationMode; test_recipient: string | null; subject: string; message_body: string | null; sent_at: Date }>(
        `SELECT id::text, delivery_mode, test_recipient, subject, message_body, sent_at
         FROM public.conclave_invitation_sends
         WHERE ${locationColumn(scope)} = $1
         ORDER BY sent_at DESC, id DESC LIMIT 1`, [scopeId],
    );
    const send = latest.rows[0];
    if (!send) return null;
    const deliveries = await pg.query<{ application_number: string; delivered: boolean }>(
        send.delivery_mode === "real"
            ? `SELECT selected.application_number, BOOL_OR(selected.delivery_status = 'sent') AS delivered
               FROM public.conclave_invitation_sends sends
               JOIN public.conclave_invitation_send_applications selected ON selected.send_id = sends.id
               WHERE sends.${locationColumn(scope)} = $1 AND sends.delivery_mode = 'real'
                 AND sends.subject = $2 AND sends.message_body = $3
                 AND selected.application_number IN (
                     SELECT application_number FROM public.conclave_shortlisted_candidates
                     WHERE scope_type = $4 AND ${locationColumn(scope)} = $1
                 )
               GROUP BY selected.application_number ORDER BY selected.application_number`
            : `SELECT application_number, FALSE AS delivered
               FROM public.conclave_invitation_send_applications
               WHERE send_id = $1 ORDER BY application_number`,
        send.delivery_mode === "real" ? [scopeId, send.subject, send.message_body, scope] : [send.id],
    );
    const deliveredCount = send.delivery_mode === "real" ? deliveries.rows.filter((row) => row.delivered).length : 0;
    return {
        applicationNumbers: deliveries.rows.map((row) => row.application_number),
        deliveryMode: send.delivery_mode,
        deliveredCount,
        notDeliveredCount: send.delivery_mode === "real" ? deliveries.rows.length - deliveredCount : 0,
        recipient: send.test_recipient,
        selectedCount: deliveries.rows.length,
        sentAt: send.sent_at,
    };
}

export async function getAlreadySentConclaveApplications(
    pg: DatabasePool, scope: ShortlistScope, scopeId: number, subject: string, message: string, applicationNumbers: string[],
) {
    const result = await pg.query<{ application_number: string }>(
        `SELECT DISTINCT selected.application_number
         FROM public.conclave_invitation_sends sends
         JOIN public.conclave_invitation_send_applications selected ON selected.send_id = sends.id
         WHERE sends.${locationColumn(scope)} = $1 AND sends.delivery_mode = 'real'
           AND sends.subject = $2 AND sends.message_body = $3
           AND selected.delivery_status = 'sent'
           AND selected.application_number = ANY($4::text[])`,
        [scopeId, subject, message, applicationNumbers],
    );
    return new Set(result.rows.map((row) => row.application_number));
}

export async function createRealConclaveInvitationBatch(
    pg: DatabasePool, scope: ShortlistScope, scopeId: number, sentByUserId: number,
    subject: string, message: string, recipients: Array<{ applicationNumber: string; email: string }>,
) {
    const client = await pg.connect();
    try {
        await client.query("BEGIN");
        const send = await client.query<{ id: string }>(
            `INSERT INTO public.conclave_invitation_sends
                (${locationColumn(scope)}, sent_by_user_id, test_recipient, subject, message_body, delivery_mode)
             VALUES ($1, $2, NULL, $3, $4, 'real') RETURNING id::text`,
            [scopeId, sentByUserId, subject, message],
        );
        await client.query(
            `INSERT INTO public.conclave_invitation_send_applications
                (send_id, application_number, recipient_email, delivery_status)
             SELECT $1::bigint, selected.application_number, selected.email, 'pending'
             FROM unnest($2::text[], $3::text[]) AS selected(application_number, email)`,
            [send.rows[0].id, recipients.map((item) => item.applicationNumber), recipients.map((item) => item.email)],
        );
        await client.query("COMMIT");
        return Number(send.rows[0].id);
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function recordRealConclaveInvitationDelivery(
    pg: DatabasePool, sendId: number, applicationNumber: string, delivered: boolean, errorMessage: string | null,
) {
    await pg.query(
        `UPDATE public.conclave_invitation_send_applications
         SET delivery_status = $3,
             delivered_at = CASE WHEN $3 = 'sent' THEN NOW() ELSE NULL END,
             delivery_error = $4
         WHERE send_id = $1 AND application_number = $2`,
        [sendId, applicationNumber, delivered ? "sent" : "failed", errorMessage],
    );
}

export type DistrictTestInvitationStatus = {
    applicationNumbers: string[];
    recipient: string;
    selectedCount: number;
    sentAt: Date;
};

export async function getDistrictTestInvitationStatus(pg: DatabasePool, districtId: number): Promise<DistrictTestInvitationStatus | null> {
    const result = await pg.query<{
        application_numbers: string[];
        recipient: string;
        sent_at: Date;
    }>(
        `SELECT latest.test_recipient AS recipient, latest.sent_at,
                ARRAY(
                    SELECT DISTINCT selected.application_number
                    FROM public.conclave_invitation_sends AS sends
                    JOIN public.conclave_invitation_send_applications AS selected ON selected.send_id = sends.id
                    WHERE sends.district_id = $1 AND sends.delivery_mode = 'test'
                    ORDER BY selected.application_number
                ) AS application_numbers
         FROM public.conclave_invitation_sends AS latest
         WHERE latest.district_id = $1 AND latest.delivery_mode = 'test'
         ORDER BY latest.sent_at DESC, latest.id DESC
         LIMIT 1`,
        [districtId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
        applicationNumbers: row.application_numbers,
        recipient: row.recipient,
        selectedCount: row.application_numbers.length,
        sentAt: row.sent_at,
    };
}

export async function recordDistrictTestInvitation(
    pg: DatabasePool,
    districtId: number,
    sentByUserId: number,
    recipient: string,
    subject: string,
    messageBody: string,
    applicationNumbers: string[],
) {
    const client = await pg.connect();
    try {
        await client.query("BEGIN");
        const send = await client.query<{ id: string }>(
            `INSERT INTO public.conclave_invitation_sends
                (district_id, sent_by_user_id, test_recipient, subject, message_body, delivery_mode)
             VALUES ($1, $2, $3, $4, $5, 'test')
             RETURNING id::text`,
            [districtId, sentByUserId, recipient, subject, messageBody],
        );
        await client.query(
            `INSERT INTO public.conclave_invitation_send_applications (send_id, application_number)
             SELECT $1::bigint, selected.application_number
             FROM unnest($2::text[]) AS selected(application_number)`,
            [send.rows[0].id, applicationNumbers],
        );
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
    return getDistrictTestInvitationStatus(pg, districtId);
}

export async function getStateTestInvitationStatus(pg: DatabasePool, stateId: number): Promise<DistrictTestInvitationStatus | null> {
    const result = await pg.query<{
        application_numbers: string[];
        recipient: string;
        sent_at: Date;
    }>(
        `SELECT latest.test_recipient AS recipient, latest.sent_at,
                ARRAY(
                    SELECT DISTINCT selected.application_number
                    FROM public.conclave_invitation_sends AS sends
                    JOIN public.conclave_invitation_send_applications AS selected ON selected.send_id = sends.id
                    WHERE sends.state_id = $1 AND sends.delivery_mode = 'test'
                    ORDER BY selected.application_number
                ) AS application_numbers
         FROM public.conclave_invitation_sends AS latest
         WHERE latest.state_id = $1 AND latest.delivery_mode = 'test'
         ORDER BY latest.sent_at DESC, latest.id DESC
         LIMIT 1`,
        [stateId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
        applicationNumbers: row.application_numbers,
        recipient: row.recipient,
        selectedCount: row.application_numbers.length,
        sentAt: row.sent_at,
    };
}

export async function recordStateTestInvitation(
    pg: DatabasePool,
    stateId: number,
    sentByUserId: number,
    recipient: string,
    subject: string,
    messageBody: string,
    applicationNumbers: string[],
) {
    const client = await pg.connect();
    try {
        await client.query("BEGIN");
        const send = await client.query<{ id: string }>(
            `INSERT INTO public.conclave_invitation_sends
                (state_id, sent_by_user_id, test_recipient, subject, message_body, delivery_mode)
             VALUES ($1, $2, $3, $4, $5, 'test')
             RETURNING id::text`,
            [stateId, sentByUserId, recipient, subject, messageBody],
        );
        await client.query(
            `INSERT INTO public.conclave_invitation_send_applications (send_id, application_number)
             SELECT $1::bigint, selected.application_number
             FROM unnest($2::text[]) AS selected(application_number)`,
            [send.rows[0].id, applicationNumbers],
        );
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
    return getStateTestInvitationStatus(pg, stateId);
}
