import type { DatabaseClient, DatabasePool } from "../admin/admin.service.js";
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

export class ConclaveInvitationConflictError extends Error {}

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
            ? `SELECT shortlisted.application_number,
                      EXISTS (
                          SELECT 1
                          FROM public.conclave_invitation_send_applications selected
                          WHERE selected.send_id = $2::bigint
                            AND selected.application_number = shortlisted.application_number
                            AND LOWER(BTRIM(selected.recipient_email)) = LOWER(BTRIM(participant.email))
                            AND selected.delivery_status = 'sent'
                      ) AS delivered
               FROM public.conclave_shortlisted_candidates shortlisted
               JOIN public.participant_applications application ON application.id = shortlisted.application_id
               JOIN public.participants participant ON participant.id = application.participant_id
               WHERE shortlisted.scope_type = $3 AND shortlisted.${locationColumn(scope)} = $1
               ORDER BY shortlisted.application_number`
            : `SELECT application_number, FALSE AS delivered
               FROM public.conclave_invitation_send_applications
               WHERE send_id = $1 ORDER BY application_number`,
        send.delivery_mode === "real" ? [scopeId, send.id, scope] : [send.id],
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

export async function getPendingConclaveApplications(
    pg: DatabaseClient, scope: ShortlistScope, scopeId: number,
    recipients: Array<{ applicationNumber: string; email: string }>,
) {
    const result = await pg.query<{ application_number: string }>(
        `SELECT DISTINCT selected.application_number
         FROM public.conclave_invitation_sends sends
         JOIN public.conclave_invitation_send_applications selected ON selected.send_id = sends.id
         WHERE sends.${locationColumn(scope)} = $1 AND sends.delivery_mode = 'real'
           AND selected.delivery_status = 'pending'
           AND (selected.application_number, LOWER(BTRIM(selected.recipient_email))) IN (
               SELECT requested.application_number, LOWER(BTRIM(requested.email))
               FROM UNNEST($2::text[], $3::text[]) AS requested(application_number, email)
           )`,
        [scopeId, recipients.map((recipient) => recipient.applicationNumber),
            recipients.map((recipient) => recipient.email)],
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
        const location = await client.query<{ id: string }>(scope === "state"
            ? "SELECT id::text FROM public.states WHERE id = $1 FOR UPDATE"
            : "SELECT id::text FROM public.districts WHERE id = $1 FOR UPDATE", [scopeId]);
        if (!location.rows[0]) throw new ConclaveInvitationConflictError("The Conclave location is no longer available. Reload before sending.");
        const current = await client.query<{ application_number: string; email: string | null }>(`
            SELECT shortlisted.application_number, participant.email
            FROM public.conclave_shortlisted_candidates shortlisted
            JOIN public.participant_applications application ON application.id = shortlisted.application_id
            JOIN public.participants participant ON participant.id = application.participant_id
            WHERE shortlisted.scope_type = $2 AND shortlisted.${locationColumn(scope)} = $1
            FOR SHARE OF participant`,
            [scopeId, scope],
        );
        const currentEmails = new Map(current.rows.map((row) => [row.application_number, row.email?.trim().toLowerCase()]));
        if (current.rows.length !== recipients.length || currentEmails.size !== recipients.length || recipients.some((recipient) =>
            currentEmails.get(recipient.applicationNumber) !== recipient.email.trim().toLowerCase())) {
            throw new ConclaveInvitationConflictError("The shortlist or an applicant email address changed. Reload before sending.");
        }
        if ((await getPendingConclaveApplications(client, scope, scopeId, recipients)).size > 0) {
            throw new ConclaveInvitationConflictError("An invitation for a current recipient is still pending. Check delivery before retrying.");
        }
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
         SET delivery_status = $3::text,
             delivered_at = CASE WHEN $3::text = 'sent' THEN NOW() ELSE NULL END,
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
