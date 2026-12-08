import { renderDetailRows, renderEmailTemplate } from "../email/email-template.js";

export const TEST_INVITATION_RECIPIENT = "sany.chowdhury@gmail.com";

function escapeHtml(value: string) {
    return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

function renderInvitationMessage(message: string) {
    return message.trim().split(/\r?\n\s*\r?\n/).map((block) => {
        const lines = block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const details = lines.map((line) => /^(Date|Reporting time|Venue):\s*(.+)$/i.exec(line));
        if (lines.length >= 2 && details.every(Boolean)) {
            return `
                <h2 style="margin:24px 0 0;color:#102033;font-size:16px;line-height:1.4;">Conclave details</h2>
                ${renderDetailRows(details.map((match) => ({ label: match![1], value: match![2] })))}
            `;
        }
        return `<p style="margin:0 0 18px;">${lines.map(escapeHtml).join("<br>")}</p>`;
    }).join("\n");
}

export function createConclaveInvitationEmail(input: { message: string; subject: string; scope?: "District" | "State" | "Region"; to: string }) {
    return {
        to: input.to,
        subject: input.subject,
        text: input.message,
        html: renderEmailTemplate({
            title: `${input.scope ?? "District"} Conclave invitation`,
            preheader: `Your invitation to participate in the ${input.scope ?? "District"} Conclave.`,
            bodyHtml: renderInvitationMessage(input.message),
            footerText: "This email was sent by Seva First Innovation Challenge.",
        }),
    };
}

export function createTestInvitationEmail(input: { message: string; subject: string; scope?: "District" | "State" | "Region" }) {
    return createConclaveInvitationEmail({ ...input, to: TEST_INVITATION_RECIPIENT });
}
