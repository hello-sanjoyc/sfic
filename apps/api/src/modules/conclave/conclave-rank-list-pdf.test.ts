import assert from "node:assert/strict";
import { test } from "node:test";
import { generateConclaveRankListPdf } from "./conclave-rank-list-pdf.js";

test("Region rank list PDF uses one combined list without a shortlist label", () => {
    const pdf = generateConclaveRankListPdf({
        districtName: "", stateName: "Eastern Region", scope: "Region", result: true, fullMarks: 100,
        cards: [{ applicationNumber: "APP-1", applicantName: "Applicant", challengeCategory: "Innovation",
            phone: null, email: null, rank: 1, score: 75.5 }],
    }).toString("latin1");
    assert.match(pdf, /Region Conclave Result - Rank List/);
    assert.match(pdf, /Eastern Region  \|  1 participants/);
    assert.match(pdf, /Marks \/ 100/);
    assert.match(pdf, /75\.50 \/ 100/);
    assert.doesNotMatch(pdf, /shortlisted participants|Junior Rank List|Open Rank List/);
});
