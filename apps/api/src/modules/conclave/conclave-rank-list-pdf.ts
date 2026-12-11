type Category = "JUNIOR" | "OPEN";
type PdfRankCard = {
    applicationNumber: string;
    applicantName: string;
    location?: string | null;
    challengeCategory: string | null;
    phone: string | null;
    email: string | null;
    rank: number | null;
    score: number | null;
};

const pageWidth = 842.88;
const pageHeight = 595.92;
const margin = 40;
const contentWidth = pageWidth - margin * 2;
const columns = [38, 50, 120, 150, 180, 160, contentWidth - 698];
const districtColumns = [38, 50, 120, 120, 210, 160, contentWidth - 698];
const labels = ["Sl #", "Rank #", "Application Number", "Applicant's Name", "Challenge Category", "Phone / Email", "Score"];
const resultColumns = [38, 72, 110, 145, 175, 145, contentWidth - 685];
const districtResultColumns = [38, 72, 110, 115, 205, 145, contentWidth - 685];
const resultLabels = ["Sl #", "Conclave rank", "Application Number", "Applicant's Name", "Challenge Category", "Phone / Email"];
const navy = "0.04 0.12 0.23";
const muted = "0.29 0.36 0.46";
const border = "0.79 0.84 0.9";
const panel = "0.97 0.98 0.99";

function safeText(value: unknown) {
    // The existing application PDFs use the standard PDF Helvetica font.
    return String(value ?? "-").replace(/[^\x20-\x7E]/g, "?").replace(/\\/g, "\\\\")
        .replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrap(value: unknown, width: number) {
    const maxChars = Math.max(1, Math.floor((width - 14) / 4.4));
    const lines: string[] = [];
    for (const part of (String(value ?? "-").trim() || "-").split(/\r?\n/)) {
        const text = part.replace(/\s+/g, " ").trim() || "-";
        for (let index = 0; index < text.length; index += maxChars)
            lines.push(text.slice(index, index + maxChars));
    }
    return lines;
}

function pdfText(text: unknown, x: number, y: number, size = 8, bold = false) {
    return `${navy} rg BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${safeText(text)}) Tj ET`;
}

function line(y: number) {
    return `${border} RG ${margin} ${y} m ${pageWidth - margin} ${y} l S`;
}

function tableWidths(result: boolean, scope?: "District" | "State" | "Region") {
    return scope === "State" || scope === "Region"
        ? result ? resultColumns : columns
        : result ? districtResultColumns : districtColumns;
}

function tableHeader(y: number, result: boolean, fullMarks: number, scope?: "District" | "State" | "Region") {
    const ops = [`${panel} rg ${margin} ${y - 28} ${contentWidth} 28 re f`, line(y - 28)];
    const widths = tableWidths(result, scope);
    const headings = result ? [...resultLabels, `Marks / ${fullMarks}`] : labels;
    let x = margin;
    headings.forEach((label, index) => {
        ops.push(pdfText(label, x + 7, y - 18, 8, true));
        x += widths[index];
    });
    return ops;
}

function row(card: PdfRankCard, y: number, index: number, result: boolean, fullMarks: number, scope?: "District" | "State" | "Region") {
    const widths = tableWidths(result, scope);
    const applicant = scope === "Region" && card.location ? `${card.applicantName}\n${card.location}` : card.applicantName;
    const values = [String(index + 1), card.rank === null ? "-" : `#${card.rank}`, card.applicationNumber, applicant,
        card.challengeCategory ?? "-", `${card.phone || "-"}\n${card.email || "-"}`,
        card.score === null ? "-" : `${Number(card.score).toFixed(2)} / ${fullMarks}`];
    const cells = values.map((value, cellIndex) => wrap(value, widths[cellIndex]));
    const height = Math.max(30, Math.max(...cells.map((cell) => cell.length)) * 11 + 12);
    const ops = [];
    if (index % 2 === 1) ops.push(`${panel} rg ${margin} ${y - height} ${contentWidth} ${height} re f`);
    let x = margin;
    cells.forEach((cell, cellIndex) => {
        cell.forEach((value, lineIndex) => ops.push(pdfText(value, x + 7, y - 17 - lineIndex * 11)));
        x += widths[cellIndex];
    });
    ops.push(line(y - height));
    return { height, ops };
}

export function generateConclaveRankListPdf(input: {
    category?: Category;
    districtName: string;
    stateName: string;
    cards: PdfRankCard[];
    scope?: "District" | "State" | "Region";
    result?: boolean;
    fullMarks?: number;
    heading?: string;
}) {
    const fullMarks = input.fullMarks ?? (input.result ? 50 : 100);
    const pages: string[][] = [];
    const newPage = () => {
        const ops = [
            pdfText("Seva First Innovation Challenge", 304, pageHeight - 40, 15, true),
            pdfText("Under Seva Sankalp Abhiyan", 341, pageHeight - 56, 10),
            line(pageHeight - 72),
            pdfText(input.heading ?? `${input.scope ?? "District"} Conclave${input.result ? " Result" : ""} - ${input.category ? `${input.category === "JUNIOR" ? "Junior" : "Open"} ` : ""}Rank List`, margin, pageHeight - 100, 14, true),
            pdfText(`${input.districtName ? `${input.districtName}, ` : ""}${input.stateName}  |  ${input.cards.length} ${input.scope === "Region" ? "participants" : input.result ? "shortlisted participants" : "rank holders"}`, margin, pageHeight - 120, 9),
            ...tableHeader(pageHeight - 139, Boolean(input.result), fullMarks, input.scope),
        ];
        pages.push(ops);
        return pageHeight - 167;
    };

    let y = newPage();
    input.cards.forEach((card, index) => {
        const drawn = row(card, y, index, Boolean(input.result), fullMarks, input.scope);
        if (y - drawn.height < 60) y = newPage();
        const current = row(card, y, index, Boolean(input.result), fullMarks, input.scope);
        pages[pages.length - 1].push(...current.ops);
        y -= current.height;
    });
    if (input.cards.length === 0) pages[0].push(pdfText(input.result ? "No ranked Conclave participants are available." : "No qualifying completed evaluations are available.", margin + 7, y - 22, 9));

    const objects: string[] = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        `<< /Type /Pages /Kids [${pages.map((_, index) => `${3 + index * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    ];
    pages.forEach((ops, index) => {
        const pageId = 3 + index * 2;
        const contentId = pageId + 1;
        ops.push(`${muted} rg BT /F1 8 Tf ${pageWidth - 104} 28 Td (Page ${index + 1} of ${pages.length}) Tj ET`);
        const content = ops.join("\n");
        objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> /F2 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> >> >> /Contents ${contentId} 0 R >>`);
        objects.push(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
    });

    let pdf = "%PDF-1.4\n";
    const offsets = [0];
    objects.forEach((object, index) => {
        offsets.push(Buffer.byteLength(pdf, "latin1"));
        pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xrefOffset = Buffer.byteLength(pdf, "latin1");
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    offsets.slice(1).forEach((offset) => { pdf += `${String(offset).padStart(10, "0")} 00000 n \n`; });
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    return Buffer.from(pdf, "latin1");
}
