import { createHash } from "node:crypto";
import type { DatabasePool } from "../admin/admin.service.js";
import { getConclaveInvitationMode, type ConclaveInvitationMode } from "./conclave-invitation.service.js";

export type RegionInvitationStatus = {
    applicationNumbers: string[];
    deliveryMode: ConclaveInvitationMode;
    deliveredCount: number;
    notDeliveredCount: number;
    recipient: string | null;
    selectedCount: number;
    sentAt: Date;
    subject: string;
    messageBody: string;
};

export async function getRegionInvitationStatus(pg: DatabasePool, regionCode: string): Promise<RegionInvitationStatus | null> {
    const latest = await pg.query<{
        id: string; delivery_mode: ConclaveInvitationMode; test_recipient: string | null;
        subject: string; message_body: string; sent_at: Date;
    }>(`
        SELECT id::text, delivery_mode, test_recipient, subject, message_body, sent_at
        FROM public.conclave_invitation_sends
        WHERE region_code = $1
        ORDER BY sent_at DESC, id DESC LIMIT 1
    `, [regionCode]);
    const send = latest.rows[0];
    if (!send) return null;
    const deliveries = await pg.query<{ application_number: string; delivered: boolean }>(
        send.delivery_mode === "real"
            ? `SELECT selected.application_number, BOOL_OR(selected.delivery_status = 'sent') AS delivered
               FROM public.conclave_invitation_sends sends
               JOIN public.conclave_invitation_send_applications selected ON selected.send_id = sends.id
               WHERE sends.region_code = $1 AND sends.delivery_mode = 'real'
                 AND sends.subject = $2 AND sends.message_body = $3
               GROUP BY selected.application_number ORDER BY selected.application_number`
            : `SELECT application_number, FALSE AS delivered
               FROM public.conclave_invitation_send_applications
               WHERE send_id = $1 ORDER BY application_number`,
        send.delivery_mode === "real" ? [regionCode, send.subject, send.message_body] : [send.id],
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
        subject: send.subject,
        messageBody: send.message_body ?? "",
    };
}

export async function getRegionInvitationState(pg: DatabasePool, regionCode: string) {
    const [mode, status] = await Promise.all([
        getConclaveInvitationMode(pg), getRegionInvitationStatus(pg, regionCode),
    ]);
    return { mode, status };
}

export type RegionInvitationRecipient = { applicationNumber: string; email: string };

function deliveryKey(regionCode: string, recipient: RegionInvitationRecipient, subject: string, message: string) {
    return createHash("sha256")
        .update([regionCode, recipient.applicationNumber, recipient.email.toLowerCase(), subject, message].join("\0"))
        .digest("hex");
}

export async function reserveRegionRealInvitation(
    pg: DatabasePool, regionCode: string, userId: number, subject: string, message: string,
    recipients: RegionInvitationRecipient[],
) {
    const client = await pg.connect();
    try {
        await client.query("BEGIN");
        const send = await client.query<{ id: string }>(`
            INSERT INTO public.conclave_invitation_sends
                (region_code, sent_by_user_id, test_recipient, subject, message_body, delivery_mode)
            VALUES ($1, $2, NULL, $3, $4, 'real') RETURNING id::text
        `, [regionCode, userId, subject, message]);
        const inserted = await client.query<{ application_number: string }>(`
            INSERT INTO public.conclave_invitation_send_applications
                (send_id, application_number, recipient_email, delivery_status, delivery_key)
            SELECT $1::bigint, selected.application_number, selected.email, 'pending', selected.delivery_key
            FROM unnest($2::text[], $3::text[], $4::text[])
                AS selected(application_number, email, delivery_key)
            ON CONFLICT DO NOTHING RETURNING application_number
        `, [send.rows[0].id, recipients.map((item) => item.applicationNumber),
            recipients.map((item) => item.email), recipients.map((item) => deliveryKey(regionCode, item, subject, message))]);
        if (inserted.rows.length === 0) {
            await client.query("ROLLBACK");
            return null;
        }
        await client.query("COMMIT");
        const reserved = new Set(inserted.rows.map((row) => row.application_number));
        return { sendId: Number(send.rows[0].id), recipients: recipients.filter((item) => reserved.has(item.applicationNumber)) };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function recordRegionTestInvitation(
    pg: DatabasePool, regionCode: string, userId: number, recipient: string,
    subject: string, message: string, applicationNumbers: string[],
) {
    const client = await pg.connect();
    try {
        await client.query("BEGIN");
        const send = await client.query<{ id: string }>(`
            INSERT INTO public.conclave_invitation_sends
                (region_code, sent_by_user_id, test_recipient, subject, message_body, delivery_mode)
            VALUES ($1, $2, $3, $4, $5, 'test') RETURNING id::text
        `, [regionCode, userId, recipient, subject, message]);
        await client.query(`
            INSERT INTO public.conclave_invitation_send_applications (send_id, application_number)
            SELECT $1::bigint, selected.application_number
            FROM unnest($2::text[]) AS selected(application_number)
        `, [send.rows[0].id, applicationNumbers]);
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
    return getRegionInvitationStatus(pg, regionCode);
}
