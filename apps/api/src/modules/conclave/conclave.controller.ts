import type { FastifyReply, FastifyRequest } from "fastify";
import type { AuthenticatedAdminRequest } from "../admin/admin-auth.js";
import type { AdminAccessContext } from "../admin/admin.model.js";
import type { DatabasePool } from "../admin/admin.service.js";
import { sendError, sendSuccess } from "../common/api-response.js";
import { emailService } from "../email/email.service.js";
import type { ConclaveSettingsInput, RegionConclaveSettingsInput } from "./conclave.model.js";
import { countEligibleForShortlisting } from "./conclave-eligibility.service.js";
import { getConclaveStages, MISSING_CONCLAVE_MESSAGE } from "./conclave-stage.js";
import { generateConclaveRankListPdf } from "./conclave-rank-list-pdf.js";
import { createConclaveInvitationEmail, createTestInvitationEmail, TEST_INVITATION_RECIPIENT } from "./conclave-test-invitation.js";
import { ConclaveInvitationConflictError, createRealConclaveInvitationBatch, getConclaveInvitationMode, getConclaveInvitationStatus, getPendingConclaveApplications, recordDistrictTestInvitation, recordRealConclaveInvitationDelivery, recordStateTestInvitation } from "./conclave-invitation.service.js";
import { confirmConclaveShortlist, getDistrictShortlist, getStateShortlist as readStateShortlist } from "./conclave-shortlist.service.js";
import { ConclaveResultError, confirmDistrictRegionShortlist, confirmDistrictStateShortlist, confirmStateRegionShortlist, generateDistrictConclaveRanks, generateStateConclaveRanks, getDistrictConclaveResult, getStateConclaveResult, saveDistrictConclaveMarks, saveStateConclaveMarks, type DistrictConclaveMark } from "./conclave-result.service.js";
import { generateRegionConclaveRanks, getRegionConclaveResult, saveRegionConclaveMarks } from "./conclave-region-result.service.js";
import { getRegionInvitationState, getRegionInvitationStatus, recordRegionTestInvitation, reserveRegionRealInvitation } from "./conclave-region-invitation.service.js";
import { DISTRICT_CONCLAVE_INCOMPLETE_MESSAGE, getDistrictConclaveCompletion, getDistrictEvaluationStatus, getDistrictRankCards, getDistrictSettings, getRegionSettings, getStateEvaluationStatus, getStateRankCards, getStateSettings, saveDistrictSettings, saveRegionSettings, saveStateSettings } from "./conclave.service.js";

async function districtConclaveBlockReason(request: FastifyRequest, stateId: number) {
    const stages = await getConclaveStages(pg(request), stateId);
    return stages.districtEnabled && stages.stateEnabled &&
        !(await getDistrictConclaveCompletion(pg(request), stateId)).ready
        ? DISTRICT_CONCLAVE_INCOMPLETE_MESSAGE : null;
}

const regionCode = "EASTERN_REGION";
const regionStates = ["west bengal", "bihar", "jharkhand"];
const allowedRoles = new Set(["SUPERADMIN", "ADMIN_REGION", "REGION_ADMIN", "ADMIN_STATE", "STATE_ADMIN", "ADMIN_DISTRICT", "DISTRICT_ADMIN"]);

function admin(request: FastifyRequest) {
    return (request as AuthenticatedAdminRequest).adminAccess;
}

function role(access: AdminAccessContext) {
    return access.role.trim().toUpperCase().replace(/[\s-]+/g, "_");
}

function pg(request: FastifyRequest) {
    return (request.server as FastifyRequest["server"] & { pg: DatabasePool }).pg;
}

function validDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function parseInput(body: unknown): ConclaveSettingsInput | null {
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const data = body as Record<string, unknown>;
    const { conclaveDate, capacity, venue, reportingTime, contactPerson, contactNumber, juryEvaluationDeadline, additionalInstructions } = data;
    if (typeof conclaveDate !== "string" || !validDate(conclaveDate) ||
        typeof capacity !== "number" || !Number.isSafeInteger(capacity) || capacity < 1 ||
        typeof venue !== "string" || !venue.trim() || venue.length > 2000 ||
        typeof reportingTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(reportingTime) ||
        typeof contactPerson !== "string" || !contactPerson.trim() || contactPerson.length > 255 ||
        typeof contactNumber !== "string" || !/^\d{10}$/.test(contactNumber) ||
        typeof juryEvaluationDeadline !== "string" || !/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(juryEvaluationDeadline) ||
        !validDate(juryEvaluationDeadline.slice(0, 10)) ||
        (additionalInstructions !== undefined && (typeof additionalInstructions !== "string" || additionalInstructions.length > 10000))) return null;

    const [year, month, day] = conclaveDate.split("-").map(Number);
    const expected = new Date(Date.UTC(year, month - 1, day));
    expected.setUTCDate(expected.getUTCDate() - 3);
    if (juryEvaluationDeadline.slice(0, 10) > expected.toISOString().slice(0, 10)) return null;

    return { conclaveDate, capacity, venue: venue.trim(), reportingTime,
        contactPerson: contactPerson.trim(), contactNumber, juryEvaluationDeadline,
        additionalInstructions: typeof additionalInstructions === "string" ? additionalInstructions.trim() : "" };
}

export function parseRegionInput(body: unknown): RegionConclaveSettingsInput | null {
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const data = body as Record<string, unknown>;
    const { conclaveDate, capacity, venue, reportingTime, contactPerson, contactNumber, additionalInstructions } = data;
    if (typeof conclaveDate !== "string" || !validDate(conclaveDate) ||
        typeof capacity !== "number" || !Number.isSafeInteger(capacity) || capacity < 1 ||
        typeof venue !== "string" || !venue.trim() || venue.length > 2000 ||
        typeof reportingTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(reportingTime) ||
        typeof contactPerson !== "string" || !contactPerson.trim() || contactPerson.length > 255 ||
        typeof contactNumber !== "string" || !/^\d{10}$/.test(contactNumber) ||
        (additionalInstructions !== undefined && (typeof additionalInstructions !== "string" || additionalInstructions.length > 10000))) return null;
    return { conclaveDate, capacity, venue: venue.trim(), reportingTime, contactPerson: contactPerson.trim(),
        contactNumber, additionalInstructions: typeof additionalInstructions === "string" ? additionalInstructions.trim() : "" };
}

async function districtAccess(request: FastifyRequest, reply: FastifyReply) {
    const access = admin(request);
    const id = Number((request.params as { districtId: string }).districtId);
    if (!allowedRoles.has(role(access))) {
        sendError(request, reply, { message: "Access is not available for this user role.", statusCode: 403 });
        return null;
    }
    if (!Number.isSafeInteger(id) || id < 1) {
        sendError(request, reply, { message: "Invalid district ID.", statusCode: 400 });
        return null;
    }
    const result = await pg(request).query<{ state_id: string; state_name: string }>(
        `SELECT d.state_id::text, s.name_en AS state_name FROM public.districts d JOIN public.states s ON s.id = d.state_id WHERE d.id = $1 AND d.is_active = TRUE AND s.is_active = TRUE`, [id]);
    const district = result.rows[0];
    if (!district) {
        sendError(request, reply, { message: "District not found.", statusCode: 404 });
        return null;
    }
    const adminRole = role(access);
    const allowed = adminRole === "SUPERADMIN" ||
        (adminRole === "ADMIN_REGION" || adminRole === "REGION_ADMIN"
            ? regionStates.includes(district.state_name.trim().toLowerCase())
            : (adminRole === "ADMIN_STATE" || adminRole === "STATE_ADMIN")
                ? access.stateId === Number(district.state_id)
                : access.stateId === Number(district.state_id) && access.districtId === id);
    if (!allowed) {
        sendError(request, reply, { message: "Access is not available for this district.", statusCode: 403 });
        return null;
    }
    const stages = await getConclaveStages(pg(request), Number(district.state_id));
    if (!stages.districtEnabled) {
        sendError(request, reply, { message: stages.stateEnabled ? "District Conclave is disabled for this state." : MISSING_CONCLAVE_MESSAGE, statusCode: 409 });
        return null;
    }
    return id;
}

async function stateAccess(request: FastifyRequest, reply: FastifyReply) {
    const access = admin(request);
    const adminRole = role(access);
    const id = Number((request.params as { stateId: string }).stateId);
    if (!["SUPERADMIN", "ADMIN_REGION", "REGION_ADMIN", "ADMIN_STATE", "STATE_ADMIN"].includes(adminRole)) {
        sendError(request, reply, { message: "Access is not available for this user role.", statusCode: 403 });
        return null;
    }
    if (!Number.isSafeInteger(id) || id < 1) {
        sendError(request, reply, { message: "Invalid state ID.", statusCode: 400 });
        return null;
    }
    const result = await pg(request).query<{ name: string }>(
        `WITH state_codes(name, code) AS (
            VALUES ('west bengal', 'WB'), ('bihar', 'BI'), ('jharkhand', 'JH')
         )
         SELECT s.name_en AS name
         FROM public.states s
         JOIN state_codes sc ON sc.name = LOWER(TRIM(s.name_en))
         WHERE s.id = $1 AND s.is_active = TRUE`,
        [id],
    );
    const state = result.rows[0];
    if (!state) {
        sendError(request, reply, { message: "State Conclave not found.", statusCode: 404 });
        return null;
    }
    if ((adminRole === "ADMIN_REGION" || adminRole === "REGION_ADMIN") && !regionStates.includes(state.name.trim().toLowerCase()) ||
        (adminRole === "ADMIN_STATE" || adminRole === "STATE_ADMIN") && access.stateId !== id) {
        sendError(request, reply, { message: "Access is not available for this State Conclave.", statusCode: 403 });
        return null;
    }
    const stages = await getConclaveStages(pg(request), id);
    if (!stages.stateEnabled) {
        sendError(request, reply, { message: stages.districtEnabled ? "State Conclave is disabled for this state." : MISSING_CONCLAVE_MESSAGE, statusCode: 409 });
        return null;
    }
    return id;
}

function regionAccess(request: FastifyRequest, reply: FastifyReply) {
    const access = admin(request);
    const code = (request.params as { regionCode: string }).regionCode;
    if (code !== regionCode) {
        sendError(request, reply, { message: "Region not found.", statusCode: 404 });
        return false;
    }
    if (!["SUPERADMIN", "ADMIN_REGION", "REGION_ADMIN"].includes(role(access))) {
        sendError(request, reply, { message: "Access is not available for this region.", statusCode: 403 });
        return false;
    }
    return true;
}

async function getDistrict(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    return sendSuccess(request, reply, { data: await getDistrictSettings(pg(request), id), message: "Conclave settings fetched." });
}

async function getRankCards(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    const invitationStatus = getConclaveInvitationStatus(pg(request), "district", id).catch((error: unknown) => {
        // Keep Rank Cards readable until the invitation migration is applied.
        if (error && typeof error === "object" && "code" in error && error.code === "42P01") return null;
        throw error;
    });
    const [result, invitation, invitationMode] = await Promise.all([
        getDistrictRankCards(pg(request), id),
        invitationStatus,
        getConclaveInvitationMode(pg(request)),
    ]);
    return sendSuccess(request, reply, { data: { ...result, invitation, invitationMode }, message: "District Rank Cards fetched." });
}

async function getShortlist(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    return sendSuccess(request, reply, { data: await getDistrictShortlist(pg(request), id), message: "District shortlist fetched." });
}

export function parseShortlistNumbers(body: unknown): string[] | null {
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 || !("applicationNumbers" in body)) {
        return null;
    }
    const applicationNumbers = (body as { applicationNumbers: unknown }).applicationNumbers;
    if (!Array.isArray(applicationNumbers) || applicationNumbers.length < 1 ||
        !applicationNumbers.every((value) => typeof value === "string" && value.length > 0 && value.length <= 40) ||
        new Set(applicationNumbers).size !== applicationNumbers.length) {
        return null;
    }
    return applicationNumbers;
}

async function confirmShortlist(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    const applicationNumbers = parseShortlistNumbers(request.body);
    if (!applicationNumbers) return sendError(request, reply, { message: "Select at least one unique rank holder.", statusCode: 400 });
    const settings = await getDistrictSettings(pg(request), id);
    if (!settings) return sendError(request, reply, { message: "Configure this District Conclave before confirming a shortlist.", statusCode: 409 });
    if (applicationNumbers.length > settings.capacity) {
        return sendError(request, reply, { message: "Selection exceeds the configured District Conclave capacity.", statusCode: 400 });
    }
    const rankList = await getDistrictRankCards(pg(request), id);
    const selectedNumbers = new Set(applicationNumbers);
    const selectedCards = rankList.cards.filter((card) => selectedNumbers.has(card.applicationNumber));
    if (selectedCards.length !== applicationNumbers.length) {
        return sendError(request, reply, { message: "Selection includes an application that is not an eligible district rank holder.", statusCode: 400 });
    }
    try {
        const shortlist = await confirmConclaveShortlist(pg(request), "district", id, admin(request).userId, selectedCards);
        return sendSuccess(request, reply, { data: shortlist, message: "District shortlist confirmed." });
    } catch (error) { return resultRuleError(request, reply, error); }
}

async function getDistrictResult(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    const state = await pg(request).query<{ state_id: string }>("SELECT state_id::text FROM public.districts WHERE id = $1", [id]);
    const stages = await getConclaveStages(pg(request), Number(state.rows[0].state_id));
    return sendSuccess(request, reply, { data: { ...await getDistrictConclaveResult(pg(request), id), nextRound: stages.stateEnabled ? "state" : "region" }, message: "District Conclave results fetched." });
}

async function downloadDistrictResultRankList(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    const category = (request.params as { category: string }).category.toUpperCase();
    if (category !== "JUNIOR" && category !== "OPEN") {
        return sendError(request, reply, { message: "Invalid rank list category.", statusCode: 400 });
    }
    const result = await getDistrictConclaveResult(pg(request), id);
    const ranked = result.candidates.filter((candidate) => candidate.category === category && candidate.conclaveRank !== null);
    if (ranked.length === 0) {
        return sendError(request, reply, { message: `Generate the ${category === "JUNIOR" ? "Junior" : "Open"} Conclave rank list before downloading it.`, statusCode: 409 });
    }
    const pdf = generateConclaveRankListPdf({
        category,
        districtName: result.districtName,
        stateName: result.stateName,
        result: true,
        cards: ranked.map((candidate) => ({
            applicationNumber: candidate.applicationNumber,
            applicantName: candidate.name,
            challengeCategory: candidate.challengeCategory,
            phone: candidate.phone,
            email: candidate.email,
            rank: candidate.conclaveRank,
            score: candidate.conclaveMark,
        })),
    });
    return reply.header("Content-Type", "application/pdf")
        .header("Cache-Control", "no-store")
        .header("Content-Length", String(pdf.length))
        .header("Content-Disposition", `attachment; filename="district-${id}-${category.toLowerCase()}-conclave-rank-list.pdf"`)
        .send(pdf);
}

async function getStateResult(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    const blockReason = await districtConclaveBlockReason(request, id);
    if (blockReason) return sendError(request, reply, { message: blockReason, statusCode: 409 });
    const stages = await getConclaveStages(pg(request), id);
    return sendSuccess(request, reply, { data: { ...await getStateConclaveResult(pg(request), id), sourceRound: stages.districtEnabled ? "district" : "screening" }, message: "State Conclave results fetched." });
}

async function downloadStateResultRankList(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    const blockReason = await districtConclaveBlockReason(request, id);
    if (blockReason) return sendError(request, reply, { message: blockReason, statusCode: 409 });
    const category = (request.params as { category: string }).category.toUpperCase();
    if (category !== "JUNIOR" && category !== "OPEN") {
        return sendError(request, reply, { message: "Invalid rank list category.", statusCode: 400 });
    }
    const result = await getStateConclaveResult(pg(request), id);
    const ranked = result.candidates.filter((candidate) => candidate.category === category && candidate.conclaveRank !== null);
    if (ranked.length === 0) {
        return sendError(request, reply, { message: `Generate the ${category === "JUNIOR" ? "Junior" : "Open"} Conclave rank list before downloading it.`, statusCode: 409 });
    }
    const pdf = generateConclaveRankListPdf({
        category,
        districtName: "",
        stateName: result.stateName,
        scope: "State",
        result: true,
        cards: ranked.map((candidate) => ({
            applicationNumber: candidate.applicationNumber,
            applicantName: candidate.name,
            challengeCategory: candidate.challengeCategory,
            phone: candidate.phone,
            email: candidate.email,
            rank: candidate.conclaveRank,
            score: candidate.conclaveMark,
        })),
    });
    return reply.header("Content-Type", "application/pdf")
        .header("Cache-Control", "no-store")
        .header("Content-Length", String(pdf.length))
        .header("Content-Disposition", `attachment; filename="state-${id}-${category.toLowerCase()}-conclave-rank-list.pdf"`)
        .send(pdf);
}

function validConclaveMark(value: unknown, maxMark = 50): value is number | null {
    return value === null || typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= maxMark &&
        /^\d{1,3}(?:\.\d{1,2})?$/.test(String(value));
}

function parseDistrictMarks(body: unknown, maxMark = 50): DistrictConclaveMark[] | null {
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 || !("marks" in body)) return null;
    const marks = (body as { marks: unknown }).marks;
    if (!Array.isArray(marks) || marks.length < 1 || !marks.every((entry) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
        const item = entry as Record<string, unknown>;
        return Object.keys(item).length === 3 &&
            typeof item.applicationNumber === "string" && item.applicationNumber.length > 0 && item.applicationNumber.length <= 40 &&
            validConclaveMark(item.mark, maxMark) && validConclaveMark(item.expectedMark, maxMark);
    })) return null;
    if (new Set(marks.map((entry) => entry.applicationNumber)).size !== marks.length) return null;
    return marks as DistrictConclaveMark[];
}

function resultRuleError(request: FastifyRequest, reply: FastifyReply, error: unknown) {
    if (error instanceof ConclaveResultError) {
        return sendError(request, reply, { message: error.message, statusCode: error.statusCode });
    }
    throw error;
}

async function saveDistrictResultMarks(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    const marks = parseDistrictMarks(request.body);
    if (!marks) return sendError(request, reply, { message: "Provide a mark from 0 to 50, with up to two decimal places, for each shortlisted candidate. Use null for an unmarked candidate.", statusCode: 400 });
    try {
        return sendSuccess(request, reply, { data: await saveDistrictConclaveMarks(pg(request), id, marks), message: "District Conclave marks saved." });
    } catch (error) {
        return resultRuleError(request, reply, error);
    }
}

async function generateDistrictResultRanks(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    try {
        return sendSuccess(request, reply, { data: await generateDistrictConclaveRanks(pg(request), id), message: "District Conclave ranks generated." });
    } catch (error) {
        return resultRuleError(request, reply, error);
    }
}

async function confirmDistrictRegionSelection(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    const state = await pg(request).query<{ state_id: string }>("SELECT state_id::text FROM public.districts WHERE id = $1", [id]);
    const stages = await getConclaveStages(pg(request), Number(state.rows[0].state_id));
    if (stages.stateEnabled) return sendError(request, reply, { message: "This state's next round is the State Conclave. Shortlist participants for State instead.", statusCode: 409 });
    const numbers = parseShortlistNumbers(request.body);
    if (!numbers) return sendError(request, reply, { message: "Select at least one ranked candidate for the Region Conclave.", statusCode: 400 });
    try {
        return sendSuccess(request, reply, { data: await confirmDistrictRegionShortlist(pg(request), id, admin(request).userId, numbers), message: "Region Conclave shortlist confirmed." });
    } catch (error) {
        return resultRuleError(request, reply, error);
    }
}

async function confirmDistrictStateSelection(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    const state = await pg(request).query<{ state_id: string }>("SELECT state_id::text FROM public.districts WHERE id = $1", [id]);
    const stages = await getConclaveStages(pg(request), Number(state.rows[0].state_id));
    if (!stages.stateEnabled) return sendError(request, reply, { message: "State Conclave is disabled for this state.", statusCode: 409 });
    const numbers = parseShortlistNumbers(request.body);
    if (!numbers) return sendError(request, reply, { message: "Select at least one ranked candidate for the State Conclave.", statusCode: 400 });
    try {
        return sendSuccess(request, reply, { data: { ...await confirmDistrictStateShortlist(pg(request), id, admin(request).userId, numbers), nextRound: "state" }, message: "State Conclave qualifiers saved." });
    } catch (error) { return resultRuleError(request, reply, error); }
}

async function saveStateResultMarks(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    const blockReason = await districtConclaveBlockReason(request, id);
    if (blockReason) return sendError(request, reply, { message: blockReason, statusCode: 409 });
    const marks = parseDistrictMarks(request.body);
    if (!marks) return sendError(request, reply, { message: "Provide a mark from 0 to 50, with up to two decimal places, for each shortlisted candidate. Use null for an unmarked candidate.", statusCode: 400 });
    try {
        return sendSuccess(request, reply, { data: await saveStateConclaveMarks(pg(request), id, marks), message: "State Conclave marks saved." });
    } catch (error) {
        return resultRuleError(request, reply, error);
    }
}

async function generateStateResultRanks(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    const blockReason = await districtConclaveBlockReason(request, id);
    if (blockReason) return sendError(request, reply, { message: blockReason, statusCode: 409 });
    try {
        return sendSuccess(request, reply, { data: await generateStateConclaveRanks(pg(request), id), message: "State Conclave ranks generated." });
    } catch (error) {
        return resultRuleError(request, reply, error);
    }
}

async function confirmStateRegionSelection(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    const blockReason = await districtConclaveBlockReason(request, id);
    if (blockReason) return sendError(request, reply, { message: blockReason, statusCode: 409 });
    const numbers = parseShortlistNumbers(request.body);
    if (!numbers) return sendError(request, reply, { message: "Select at least one ranked candidate for the Region Conclave.", statusCode: 400 });
    try {
        return sendSuccess(request, reply, { data: await confirmStateRegionShortlist(pg(request), id, admin(request).userId, numbers), message: "Region Conclave shortlist confirmed." });
    } catch (error) {
        return resultRuleError(request, reply, error);
    }
}

async function sendTestInvitation(request: FastifyRequest, reply: FastifyReply) {
    if (process.env.NODE_ENV === "production") {
        return sendError(request, reply, { message: "Test invitations are unavailable in production.", statusCode: 403 });
    }
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    const body = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some((key) => !["applicationNumbers", "subject", "message"].includes(key))) {
        return sendError(request, reply, { message: "Provide selected application numbers, subject and message only.", statusCode: 400 });
    }
    const { applicationNumbers, subject, message } = body as { applicationNumbers?: unknown; subject?: unknown; message?: unknown };
    if (typeof subject !== "string" || !subject.trim() || subject.length > 240 || /[\r\n]/.test(subject) ||
        typeof message !== "string" || !message.trim() || message.length > 10000) {
        return sendError(request, reply, { message: "Enter a subject and invitation message.", statusCode: 400 });
    }
    if (!Array.isArray(applicationNumbers) || applicationNumbers.length < 1 ||
        !applicationNumbers.every((value) => typeof value === "string" && value.length > 0 && value.length <= 40) ||
        new Set(applicationNumbers).size !== applicationNumbers.length) {
        return sendError(request, reply, { message: "Select at least one unique rank holder.", statusCode: 400 });
    }
    const settings = await getDistrictSettings(pg(request), id);
    if (!settings) return sendError(request, reply, { message: "Configure this District Conclave before sending a test invitation.", statusCode: 409 });
    if (applicationNumbers.length > settings.capacity) {
        return sendError(request, reply, { message: "Selection exceeds the configured District Conclave capacity.", statusCode: 400 });
    }
    const shortlist = await getDistrictShortlist(pg(request), id);
    if (!shortlist || shortlist.applicationNumbers.length !== applicationNumbers.length ||
        !applicationNumbers.every((number) => shortlist.applicationNumbers.includes(number))) {
        return sendError(request, reply, { message: "Confirm this exact shortlist before preparing an invitation.", statusCode: 409 });
    }
    const rankList = await getDistrictRankCards(pg(request), id);
    const selectedNumbers = new Set<string>(applicationNumbers);
    const selectedCards = rankList.cards.filter((card) => selectedNumbers.has(card.applicationNumber));
    if (selectedCards.length !== applicationNumbers.length) {
        return sendError(request, reply, { message: "Selection includes an application that is not an eligible district rank holder.", statusCode: 400 });
    }
    const email = createTestInvitationEmail({
        message: message.trim(),
        subject: subject.trim(),
    });
    let delivery;
    try {
        delivery = await emailService.sendEmail(email);
    } catch (cause) {
        request.log.error(cause, "District Conclave test invitation failed");
        return sendError(request, reply, { message: "Test invitation could not be sent.", statusCode: 502 });
    }
    if (!delivery.delivered) {
        return sendError(request, reply, { message: delivery.reason ?? "SMTP is not configured.", statusCode: 503 });
    }
    try {
        const invitation = await recordDistrictTestInvitation(
            pg(request), id, admin(request).userId, TEST_INVITATION_RECIPIENT,
            subject.trim(), message.trim(), selectedCards.map((card) => card.applicationNumber),
        );
        return sendSuccess(request, reply, {
            data: invitation,
            message: `Test invitation sent only to ${TEST_INVITATION_RECIPIENT}.`,
        });
    } catch (cause) {
        request.log.error(cause, "District Conclave test invitation delivered but selection could not be saved");
        return sendError(request, reply, {
            message: "Test invitation was delivered, but its selection could not be saved. Check the invitation record before sending again.",
            statusCode: 500,
        });
    }
}

async function downloadRankList(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    const category = (request.params as { category: string }).category.toUpperCase();
    if (category !== "JUNIOR" && category !== "OPEN") {
        return sendError(request, reply, { message: "Invalid rank list category.", statusCode: 400 });
    }
    const data = await getDistrictRankCards(pg(request), id);
    const pdf = generateConclaveRankListPdf({
        category,
        districtName: data.districtName,
        stateName: data.stateName,
        cards: data.cards.filter((card) => card.category === category),
    });
    return reply.header("Content-Type", "application/pdf")
        .header("Content-Length", String(pdf.length))
        .header("Content-Disposition", `attachment; filename="district-${id}-${category.toLowerCase()}-rank-list.pdf"`)
        .send(pdf);
}

async function getEvaluationStatus(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    return sendSuccess(request, reply, {
        data: await getDistrictEvaluationStatus(pg(request), id),
        message: "District evaluation status fetched.",
    });
}

async function getEligibleStateConclaves(request: FastifyRequest, reply: FastifyReply) {
    const access = admin(request);
    const adminRole = role(access);
    const stateAdmin = adminRole === "ADMIN_STATE" || adminRole === "STATE_ADMIN";
    if (!["SUPERADMIN", "ADMIN_REGION", "REGION_ADMIN"].includes(adminRole) && !stateAdmin) {
        return sendError(request, reply, { message: "Access is not available for this user role.", statusCode: 403 });
    }
    if (stateAdmin && !access.stateId) {
        return sendError(request, reply, { message: "An assigned state is required.", statusCode: 403 });
    }

    const result = await pg(request).query<{ id: string; name: string }>(
        `WITH state_codes(name, code) AS (
            VALUES ('west bengal', 'WB'), ('bihar', 'BI'), ('jharkhand', 'JH')
         )
         SELECT s.id::text, s.name_en AS name
         FROM state_codes sc
         JOIN public.states s ON LOWER(TRIM(s.name_en)) = sc.name AND s.is_active = TRUE
         JOIN public.app_settings flag
           ON flag.setting_key = 'JURY_STATE_EVALUATION_' || sc.code
          AND flag.is_active = TRUE
          AND LOWER(TRIM(flag.setting_value)) = 'true'
         WHERE ($1::bigint IS NULL OR s.id = $1)
         ORDER BY s.name_en`,
        [stateAdmin ? access.stateId : null],
    );
    return sendSuccess(request, reply, {
        data: { states: result.rows.map((row) => ({ id: Number(row.id), name: row.name })) },
        message: "Eligible State Conclaves fetched.",
    });
}

async function getEligibleDistrictConclaveStates(request: FastifyRequest, reply: FastifyReply) {
    const access = admin(request);
    const adminRole = role(access);
    if (!allowedRoles.has(adminRole)) {
        return sendError(request, reply, { message: "Access is not available for this user role.", statusCode: 403 });
    }
    const stateRestricted = ["ADMIN_STATE", "STATE_ADMIN", "ADMIN_DISTRICT", "DISTRICT_ADMIN"].includes(adminRole);
    const restrictedStateId = stateRestricted ? access.stateId : null;
    if (stateRestricted && !restrictedStateId) {
        return sendError(request, reply, { message: "An assigned state is required.", statusCode: 403 });
    }
    const result = await pg(request).query<{ id: string; name: string }>(
        `WITH state_codes(name, code) AS (
            VALUES ('west bengal', 'WB'), ('bihar', 'BI'), ('jharkhand', 'JH')
         )
         SELECT s.id::text, s.name_en AS name
         FROM state_codes sc
         JOIN public.states s ON LOWER(TRIM(s.name_en)) = sc.name AND s.is_active = TRUE
         JOIN public.app_settings flag
           ON flag.setting_key = 'JURY_DISTRICT_EVALUATION_' || sc.code
          AND flag.is_active = TRUE
          AND LOWER(TRIM(flag.setting_value)) = 'true'
         WHERE ($1::bigint IS NULL OR s.id = $1)
         ORDER BY s.name_en`,
        [restrictedStateId],
    );
    const unsupported = await pg(request).query<{ id: string; name: string }>(
        `WITH state_codes(name, code) AS (
            VALUES ('west bengal', 'WB'), ('bihar', 'BI'), ('jharkhand', 'JH')
         )
         SELECT s.id::text, s.name_en AS name
         FROM state_codes sc
         JOIN public.states s ON LOWER(TRIM(s.name_en)) = sc.name AND s.is_active = TRUE
         LEFT JOIN public.app_settings district
           ON district.setting_key = 'JURY_DISTRICT_EVALUATION_' || sc.code AND district.is_active = TRUE
         LEFT JOIN public.app_settings state_flag
           ON state_flag.setting_key = 'JURY_STATE_EVALUATION_' || sc.code AND state_flag.is_active = TRUE
         WHERE ($1::bigint IS NULL OR s.id = $1)
           AND COALESCE(LOWER(TRIM(district.setting_value)), 'false') <> 'true'
           AND COALESCE(LOWER(TRIM(state_flag.setting_value)), 'false') <> 'true'
         ORDER BY s.name_en`, [restrictedStateId]);
    return sendSuccess(request, reply, {
        data: {
            states: result.rows.map((row) => ({ id: Number(row.id), name: row.name })),
            unsupportedStates: unsupported.rows.map((row) => ({ id: Number(row.id), name: row.name })),
        },
        message: "Eligible District Conclave states fetched.",
    });
}

async function getEligibleForShortlisting(request: FastifyRequest, reply: FastifyReply) {
    const access = admin(request);
    const adminRole = role(access);
    if (!allowedRoles.has(adminRole)) {
        return sendError(request, reply, { message: "Access is not available for this user role.", statusCode: 403 });
    }
    const query = (request.query ?? {}) as { level?: string; stateId?: string; districtId?: string };
    const stateId = Number(query.stateId);
    const districtId = query.districtId === undefined ? null : Number(query.districtId);
    if ((query.level !== "District" && query.level !== "State") ||
        !Number.isSafeInteger(stateId) || stateId < 1 ||
        (districtId !== null && (!Number.isSafeInteger(districtId) || districtId < 1)) ||
        (query.level === "State" && districtId !== null)) {
        return sendError(request, reply, { message: "Select a valid evaluation level, state and optional district.", statusCode: 400 });
    }
    const stateRestricted = ["ADMIN_STATE", "STATE_ADMIN", "ADMIN_DISTRICT", "DISTRICT_ADMIN"].includes(adminRole);
    const districtRestricted = adminRole === "ADMIN_DISTRICT" || adminRole === "DISTRICT_ADMIN";
    if (stateRestricted && access.stateId !== stateId ||
        districtRestricted && (query.level === "State" || districtId === null || access.districtId !== districtId)) {
        return sendError(request, reply, { message: "Access is not available for this location.", statusCode: 403 });
    }
    const stages = await getConclaveStages(pg(request), stateId);
    if (!stages.districtEnabled && !stages.stateEnabled) {
        return sendError(request, reply, { message: MISSING_CONCLAVE_MESSAGE, statusCode: 409 });
    }
    if (query.level === "District" ? !stages.districtEnabled : !stages.stateEnabled) {
        return sendError(request, reply, { message: "This state is not eligible for the selected Conclave level.", statusCode: 403 });
    }
    const count = query.level === "State" && stages.districtEnabled
        ? (await getStateRankCards(pg(request), stateId)).cards.length
        : await countEligibleForShortlisting(pg(request), access, query.level, stateId, districtId);
    return sendSuccess(request, reply, { data: { count }, message: "Eligible for shortlisting count fetched." });
}

async function getState(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    return sendSuccess(request, reply, { data: await getStateSettings(pg(request), id), message: "State Conclave settings fetched." });
}

async function saveState(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    const input = parseInput(request.body);
    if (!input) return sendError(request, reply, { message: "Enter valid Conclave details. The contact number must have 10 digits and the jury deadline must be at least three calendar days before the Conclave date.", statusCode: 400 });
    return sendSuccess(request, reply, { data: await saveStateSettings(pg(request), id, input, admin(request).userId), message: "State Conclave settings saved." });
}

async function getStateStatus(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    const stages = await getConclaveStages(pg(request), id);
    const status = stages.districtEnabled ? await getStateRankCards(pg(request), id) : await getStateEvaluationStatus(pg(request), id);
    return sendSuccess(request, reply, { data: status, message: "State evaluation status fetched." });
}

async function getStateCards(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    const [result, invitation, invitationMode] = await Promise.all([
        getStateRankCards(pg(request), id),
        getConclaveInvitationStatus(pg(request), "state", id),
        getConclaveInvitationMode(pg(request)),
    ]);
    return sendSuccess(request, reply, { data: { ...result, invitation, invitationMode }, message: "State Rank Cards fetched." });
}

async function getStateShortlist(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    return sendSuccess(request, reply, { data: await readStateShortlist(pg(request), id), message: "State shortlist fetched." });
}

async function confirmStateShortlist(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    const applicationNumbers = parseShortlistNumbers(request.body);
    if (!applicationNumbers) return sendError(request, reply, { message: "Select at least one unique rank holder.", statusCode: 400 });
    const settings = await getStateSettings(pg(request), id);
    if (!settings) return sendError(request, reply, { message: "Configure this State Conclave before confirming a shortlist.", statusCode: 409 });
    if (applicationNumbers.length > settings.capacity) {
        return sendError(request, reply, { message: "Selection exceeds the configured State Conclave capacity.", statusCode: 400 });
    }
    const rankList = await getStateRankCards(pg(request), id);
    if (rankList.blockReason) return sendError(request, reply, { message: rankList.blockReason, statusCode: 409 });
    const selectedNumbers = new Set(applicationNumbers);
    const selectedCards = rankList.cards.filter((card) => selectedNumbers.has(card.applicationNumber));
    if (selectedCards.length !== applicationNumbers.length) {
        return sendError(request, reply, { message: "Selection includes an application that is not an eligible state rank holder.", statusCode: 400 });
    }
    const stages = await getConclaveStages(pg(request), id);
    try {
        const shortlist = await confirmConclaveShortlist(pg(request), "state", id, admin(request).userId, selectedCards,
            stages.districtEnabled ? "district" : "screening");
        return sendSuccess(request, reply, { data: shortlist, message: "State shortlist confirmed." });
    } catch (error) { return resultRuleError(request, reply, error); }
}

async function downloadStateRankList(request: FastifyRequest, reply: FastifyReply) {
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    const category = (request.params as { category: string }).category.toUpperCase();
    if (category !== "JUNIOR" && category !== "OPEN") {
        return sendError(request, reply, { message: "Invalid rank list category.", statusCode: 400 });
    }
    const data = await getStateRankCards(pg(request), id);
    if (data.blockReason) return sendError(request, reply, { message: data.blockReason, statusCode: 409 });
    const pdf = generateConclaveRankListPdf({
        category,
        districtName: "",
        stateName: data.stateName,
        cards: data.cards.filter((card) => card.category === category),
        scope: "State",
        fullMarks: data.sourceRound === "district" ? 50 : 100,
        heading: data.sourceRound === "district" ? `District Conclave qualifiers for State - ${category} Rank List` : undefined,
    });
    return reply.header("Content-Type", "application/pdf")
        .header("Content-Length", String(pdf.length))
        .header("Content-Disposition", `attachment; filename="state-${id}-${category.toLowerCase()}-rank-list.pdf"`)
        .send(pdf);
}

async function sendStateTestInvitation(request: FastifyRequest, reply: FastifyReply) {
    if (process.env.NODE_ENV === "production") {
        return sendError(request, reply, { message: "Test invitations are unavailable in production.", statusCode: 403 });
    }
    const id = await stateAccess(request, reply);
    if (id === null) return reply;
    const body = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some((key) => !["applicationNumbers", "subject", "message"].includes(key))) {
        return sendError(request, reply, { message: "Provide selected application numbers, subject and message only.", statusCode: 400 });
    }
    const { applicationNumbers, subject, message } = body as { applicationNumbers?: unknown; subject?: unknown; message?: unknown };
    if (typeof subject !== "string" || !subject.trim() || subject.length > 240 || /[\r\n]/.test(subject) ||
        typeof message !== "string" || !message.trim() || message.length > 10000) {
        return sendError(request, reply, { message: "Enter a subject and invitation message.", statusCode: 400 });
    }
    if (!Array.isArray(applicationNumbers) || applicationNumbers.length < 1 ||
        !applicationNumbers.every((value) => typeof value === "string" && value.length > 0 && value.length <= 40) ||
        new Set(applicationNumbers).size !== applicationNumbers.length) {
        return sendError(request, reply, { message: "Select at least one unique rank holder.", statusCode: 400 });
    }
    const settings = await getStateSettings(pg(request), id);
    if (!settings) return sendError(request, reply, { message: "Configure this State Conclave before sending a test invitation.", statusCode: 409 });
    if (applicationNumbers.length > settings.capacity) {
        return sendError(request, reply, { message: "Selection exceeds the configured State Conclave capacity.", statusCode: 400 });
    }
    const shortlist = await readStateShortlist(pg(request), id);
    if (!shortlist || shortlist.applicationNumbers.length !== applicationNumbers.length ||
        !applicationNumbers.every((number) => shortlist.applicationNumbers.includes(number))) {
        return sendError(request, reply, { message: "Confirm this exact shortlist before preparing an invitation.", statusCode: 409 });
    }
    const rankList = await getStateRankCards(pg(request), id);
    if (rankList.blockReason) return sendError(request, reply, { message: rankList.blockReason, statusCode: 409 });
    const selectedNumbers = new Set<string>(applicationNumbers);
    const selectedCards = rankList.cards.filter((card) => selectedNumbers.has(card.applicationNumber));
    if (selectedCards.length !== applicationNumbers.length) {
        return sendError(request, reply, { message: "Selection includes an application that is not an eligible state rank holder.", statusCode: 400 });
    }
    const email = createTestInvitationEmail({ message: message.trim(), subject: subject.trim(), scope: "State" });
    let delivery;
    try {
        delivery = await emailService.sendEmail(email);
    } catch (cause) {
        request.log.error(cause, "State Conclave test invitation failed");
        return sendError(request, reply, { message: "Test invitation could not be sent.", statusCode: 502 });
    }
    if (!delivery.delivered) {
        return sendError(request, reply, { message: delivery.reason ?? "SMTP is not configured.", statusCode: 503 });
    }
    try {
        const invitation = await recordStateTestInvitation(
            pg(request), id, admin(request).userId, TEST_INVITATION_RECIPIENT,
            subject.trim(), message.trim(), selectedCards.map((card) => card.applicationNumber),
        );
        return sendSuccess(request, reply, { data: invitation, message: `Test invitation sent only to ${TEST_INVITATION_RECIPIENT}.` });
    } catch (cause) {
        request.log.error(cause, "State Conclave test invitation delivered but selection could not be saved");
        return sendError(request, reply, {
            message: "The test email was delivered, but the selection could not be saved. Check the invitation record before sending again.",
            statusCode: 500,
        });
    }
}

async function sendConclaveInvitation(request: FastifyRequest, reply: FastifyReply, scope: "district" | "state") {
    const id = scope === "state" ? await stateAccess(request, reply) : await districtAccess(request, reply);
    if (id === null) return reply;
    const body = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some((key) => !["applicationNumbers", "subject", "message", "expectedMode"].includes(key))) {
        return sendError(request, reply, { message: "Provide the confirmed applications, subject, message and expected delivery mode.", statusCode: 400 });
    }
    const { applicationNumbers, subject, message, expectedMode } = body as {
        applicationNumbers?: unknown; subject?: unknown; message?: unknown; expectedMode?: unknown;
    };
    if ((expectedMode !== "test" && expectedMode !== "real") ||
        typeof subject !== "string" || !subject.trim() || subject.trim().length > 240 || /[\r\n]/.test(subject) ||
        typeof message !== "string" || !message.trim() || message.length > 10000 ||
        !Array.isArray(applicationNumbers) || applicationNumbers.length < 1 ||
        !applicationNumbers.every((value) => typeof value === "string" && value.length > 0 && value.length <= 40) ||
        new Set(applicationNumbers).size !== applicationNumbers.length) {
        return sendError(request, reply, { message: "Provide at least one unique shortlisted application and a valid invitation subject and message.", statusCode: 400 });
    }
    const mode = await getConclaveInvitationMode(pg(request));
    if (mode !== expectedMode) {
        return sendError(request, reply, { message: "The invitation delivery setting changed. Reload this page before sending.", statusCode: 409 });
    }
    const cleanedSubject = subject.trim();
    const cleanedMessage = message.trim();
    if (mode === "real" && /^\[TEST\]/i.test(cleanedSubject)) {
        return sendError(request, reply, { message: "Remove [TEST] from the subject before emailing participants.", statusCode: 400 });
    }
    const settings = scope === "state" ? await getStateSettings(pg(request), id) : await getDistrictSettings(pg(request), id);
    if (!settings) return sendError(request, reply, { message: `Configure this ${scope === "state" ? "State" : "District"} Conclave before sending invitations.`, statusCode: 409 });
    if (applicationNumbers.length > settings.capacity) {
        return sendError(request, reply, { message: "Selection exceeds the configured Conclave capacity.", statusCode: 400 });
    }
    const shortlist = scope === "state" ? await readStateShortlist(pg(request), id) : await getDistrictShortlist(pg(request), id);
    if (!shortlist || shortlist.applicationNumbers.length !== applicationNumbers.length ||
        !applicationNumbers.every((number) => shortlist.applicationNumbers.includes(number))) {
        return sendError(request, reply, { message: "Confirm this exact shortlist before sending invitations.", statusCode: 409 });
    }
    const rankList = scope === "state" ? await getStateRankCards(pg(request), id) : await getDistrictRankCards(pg(request), id);
    if (scope === "state" && "blockReason" in rankList && rankList.blockReason) {
        return sendError(request, reply, { message: rankList.blockReason, statusCode: 409 });
    }
    const selectedNumbers = new Set<string>(applicationNumbers);
    const selectedCards = rankList.cards.filter((card) => selectedNumbers.has(card.applicationNumber));
    if (selectedCards.length !== applicationNumbers.length) {
        return sendError(request, reply, { message: "The selection includes an application that is no longer an eligible rank holder.", statusCode: 409 });
    }
    const scopeLabel = scope === "state" ? "State" : "District";
    if (mode === "test") {
        let delivery;
        try {
            delivery = await emailService.sendEmail(createTestInvitationEmail({
                message: cleanedMessage, subject: cleanedSubject, scope: scopeLabel,
            }));
        } catch (cause) {
            request.log.error(cause, `${scopeLabel} Conclave test invitation failed`);
            return sendError(request, reply, { message: "Test invitation could not be sent.", statusCode: 502 });
        }
        if (!delivery.delivered) {
            return sendError(request, reply, { message: delivery.reason ?? "SMTP is not configured.", statusCode: 503 });
        }
        if (scope === "state") {
            await recordStateTestInvitation(pg(request), id, admin(request).userId, TEST_INVITATION_RECIPIENT,
                cleanedSubject, cleanedMessage, applicationNumbers);
        } else {
            await recordDistrictTestInvitation(pg(request), id, admin(request).userId, TEST_INVITATION_RECIPIENT,
                cleanedSubject, cleanedMessage, applicationNumbers);
        }
        const invitation = await getConclaveInvitationStatus(pg(request), scope, id);
        return sendSuccess(request, reply, { data: invitation, message: `Test invitation sent only to ${TEST_INVITATION_RECIPIENT}. No participants were emailed.` });
    }

    const recipients = selectedCards.map((card) => ({ applicationNumber: card.applicationNumber, email: card.email?.trim() ?? "" }));
    if (recipients.some((recipient) => recipient.email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient.email))) {
        return sendError(request, reply, { message: "Every shortlisted participant must have a valid email address.", statusCode: 409 });
    }
    const pending = await getPendingConclaveApplications(pg(request), scope, id, recipients);
    if (pending.size > 0) {
        return sendError(request, reply, { message: "A previous invitation attempt has pending deliveries. Check its delivery status before sending again.", statusCode: 409 });
    }
    let sendId: number;
    try {
        sendId = await createRealConclaveInvitationBatch(pg(request), scope, id, admin(request).userId,
            cleanedSubject, cleanedMessage, recipients);
    } catch (cause) {
        if (cause instanceof ConclaveInvitationConflictError) {
            return sendError(request, reply, { message: cause.message, statusCode: 409 });
        }
        throw cause;
    }
    let deliveryRecordFailed = false;
    for (const recipient of recipients) {
        let delivered = false;
        let deliveryError: string | null = null;
        try {
            const delivery = await emailService.sendEmail(createConclaveInvitationEmail({
                message: cleanedMessage, subject: cleanedSubject, scope: scopeLabel, to: recipient.email,
            }));
            delivered = delivery.delivered;
            if (!delivered) deliveryError = delivery.reason ?? "SMTP is not configured.";
        } catch (cause) {
            request.log.error(cause, `${scopeLabel} Conclave participant invitation failed`);
            deliveryError = "Email delivery failed.";
        }
        try {
            await recordRealConclaveInvitationDelivery(pg(request), sendId, recipient.applicationNumber, delivered, deliveryError);
        } catch (cause) {
            request.log.error(cause, `${scopeLabel} Conclave invitation delivery status could not be recorded`);
            deliveryRecordFailed = true;
        }
    }
    if (deliveryRecordFailed) {
        return sendError(request, reply, { message: "Invitations were attempted for every selected participant, but some delivery statuses could not be saved. Check delivery before sending again.", statusCode: 500 });
    }
    const invitation = await getConclaveInvitationStatus(pg(request), scope, id);
    return sendSuccess(request, reply, {
        data: invitation,
        message: `${invitation?.deliveredCount ?? 0} of ${applicationNumbers.length} participant invitations accepted by the email service${invitation?.notDeliveredCount ? `; ${invitation.notDeliveredCount} still need an invitation` : ""}.`,
    });
}

async function sendDistrictInvitation(request: FastifyRequest, reply: FastifyReply) {
    return sendConclaveInvitation(request, reply, "district");
}

async function sendStateInvitation(request: FastifyRequest, reply: FastifyReply) {
    return sendConclaveInvitation(request, reply, "state");
}

async function saveDistrict(request: FastifyRequest, reply: FastifyReply) {
    const id = await districtAccess(request, reply);
    if (id === null) return reply;
    const input = parseInput(request.body);
    if (!input) return sendError(request, reply, { message: "Enter valid Conclave details. The contact number must have 10 digits and the jury deadline must be at least three calendar days before the Conclave date.", statusCode: 400 });
    return sendSuccess(request, reply, { data: await saveDistrictSettings(pg(request), id, input, admin(request).userId), message: "Conclave settings saved." });
}

async function getRegion(request: FastifyRequest, reply: FastifyReply) {
    if (!regionAccess(request, reply)) return reply;
    return sendSuccess(request, reply, { data: await getRegionSettings(pg(request), regionCode), message: "Conclave settings fetched." });
}

async function saveRegion(request: FastifyRequest, reply: FastifyReply) {
    if (!regionAccess(request, reply)) return reply;
    const input = parseRegionInput(request.body);
    if (!input) return sendError(request, reply, { message: "Enter valid Region Conclave details. The capacity must be a positive whole number and the contact number must have 10 digits.", statusCode: 400 });
    return sendSuccess(request, reply, { data: await saveRegionSettings(pg(request), regionCode, input, admin(request).userId), message: "Conclave settings saved." });
}

async function getRegionResult(request: FastifyRequest, reply: FastifyReply) {
    if (!regionAccess(request, reply)) return reply;
    return sendSuccess(request, reply, { data: await getRegionConclaveResult(pg(request)), message: "Region Conclave results fetched." });
}

async function saveRegionResultMarks(request: FastifyRequest, reply: FastifyReply) {
    if (!regionAccess(request, reply)) return reply;
    const marks = parseDistrictMarks(request.body, 999.99);
    if (!marks) return sendError(request, reply, { message: "Provide non-negative marks with up to two decimal places for every Region Conclave participant.", statusCode: 400 });
    try {
        return sendSuccess(request, reply, { data: await saveRegionConclaveMarks(pg(request), marks), message: "Region Conclave marks saved." });
    } catch (error) {
        return resultRuleError(request, reply, error);
    }
}

async function generateRegionResultRanks(request: FastifyRequest, reply: FastifyReply) {
    if (!regionAccess(request, reply)) return reply;
    try {
        return sendSuccess(request, reply, { data: await generateRegionConclaveRanks(pg(request)), message: "Region Conclave ranks generated." });
    } catch (error) {
        return resultRuleError(request, reply, error);
    }
}

async function downloadRegionResultRankList(request: FastifyRequest, reply: FastifyReply) {
    if (!regionAccess(request, reply)) return reply;
    const result = await getRegionConclaveResult(pg(request));
    if (result.candidates.some((candidate) => candidate.conclaveMark !== null && candidate.conclaveMark > result.fullMarks)) {
        return sendError(request, reply, { message: `Some Region Conclave marks exceed the current full marks of ${result.fullMarks}. Edit those marks before downloading the rank list.`, statusCode: 409 });
    }
    const ranked = result.candidates.filter((candidate) => candidate.conclaveRank !== null);
    if (ranked.length === 0) return sendError(request, reply, { message: "Generate the Region Conclave rank list before downloading it.", statusCode: 409 });
    const pdf = generateConclaveRankListPdf({
        districtName: "", stateName: result.regionName, scope: "Region", result: true,
        fullMarks: result.fullMarks,
        cards: ranked.map((candidate) => ({
            applicationNumber: candidate.applicationNumber, applicantName: candidate.name,
            location: [candidate.districtName, candidate.stateName].filter(Boolean).join(", "),
            challengeCategory: candidate.challengeCategory, phone: candidate.phone, email: candidate.email,
            rank: candidate.conclaveRank, score: candidate.conclaveMark,
        })),
    });
    return reply.header("Content-Type", "application/pdf").header("Cache-Control", "no-store")
        .header("Content-Length", String(pdf.length))
        .header("Content-Disposition", 'attachment; filename="region-conclave-rank-list.pdf"').send(pdf);
}

async function getRegionInvitations(request: FastifyRequest, reply: FastifyReply) {
    if (!regionAccess(request, reply)) return reply;
    return sendSuccess(request, reply, { data: await getRegionInvitationState(pg(request), regionCode), message: "Region Conclave invitation status fetched." });
}

async function sendRegionInvitation(request: FastifyRequest, reply: FastifyReply) {
    if (!regionAccess(request, reply)) return reply;
    const body = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some((key) => !["applicationNumbers", "subject", "message", "expectedMode"].includes(key))) {
        return sendError(request, reply, { message: "Provide the Region participants, subject, message and expected delivery mode.", statusCode: 400 });
    }
    const { applicationNumbers, subject, message, expectedMode } = body as {
        applicationNumbers?: unknown; subject?: unknown; message?: unknown; expectedMode?: unknown;
    };
    if ((expectedMode !== "test" && expectedMode !== "real") ||
        typeof subject !== "string" || !subject.trim() || subject.trim().length > 240 || /[\r\n]/.test(subject) ||
        typeof message !== "string" || !message.trim() || message.length > 10000 ||
        !Array.isArray(applicationNumbers) || applicationNumbers.length < 1 ||
        !applicationNumbers.every((value) => typeof value === "string" && value.length > 0 && value.length <= 40) ||
        new Set(applicationNumbers).size !== applicationNumbers.length) {
        return sendError(request, reply, { message: "Provide unique Region participants and a valid invitation subject and message.", statusCode: 400 });
    }
    const mode = await getConclaveInvitationMode(pg(request));
    if (mode !== expectedMode) return sendError(request, reply, { message: "The invitation delivery setting changed. Reload this page before sending.", statusCode: 409 });
    const cleanedSubject = subject.trim();
    const cleanedMessage = message.trim();
    if (mode === "real" && /^\[TEST\]/i.test(cleanedSubject)) {
        return sendError(request, reply, { message: "Remove [TEST] from the subject before emailing participants.", statusCode: 400 });
    }
    const settings = await getRegionSettings(pg(request), regionCode);
    if (!settings) return sendError(request, reply, { message: "Configure the Region Conclave before sending invitations.", statusCode: 409 });
    const result = await getRegionConclaveResult(pg(request));
    const participants = result.candidates;
    const selectedNumbers = new Set<string>(applicationNumbers);
    if (participants.length === 0 || participants.length !== selectedNumbers.size ||
        participants.some((candidate) => !selectedNumbers.has(candidate.applicationNumber))) {
        return sendError(request, reply, { message: "The Region Conclave participant list changed. Reload before sending invitations.", statusCode: 409 });
    }
    if (participants.length > settings.capacity) {
        return sendError(request, reply, { message: "The Region Conclave participant count exceeds the configured capacity.", statusCode: 409 });
    }
    if (mode === "test") {
        let delivery;
        try {
            delivery = await emailService.sendEmail(createTestInvitationEmail({
                message: cleanedMessage, subject: cleanedSubject, scope: "Region",
            }));
        } catch (cause) {
            request.log.error(cause, "Region Conclave test invitation failed");
            return sendError(request, reply, { message: "Test invitation could not be sent.", statusCode: 502 });
        }
        if (!delivery.delivered) return sendError(request, reply, { message: delivery.reason ?? "SMTP is not configured.", statusCode: 503 });
        try {
            const invitation = await recordRegionTestInvitation(pg(request), regionCode, admin(request).userId,
                TEST_INVITATION_RECIPIENT, cleanedSubject, cleanedMessage, applicationNumbers);
            return sendSuccess(request, reply, { data: invitation, message: `Test invitation sent only to ${TEST_INVITATION_RECIPIENT}. No participants were emailed.` });
        } catch (cause) {
            request.log.error(cause, "Region Conclave test invitation delivered but could not be recorded");
            return sendError(request, reply, { message: "The test email was delivered, but its record could not be saved. Check before sending again.", statusCode: 500 });
        }
    }

    const recipients = participants.map((candidate) => ({ applicationNumber: candidate.applicationNumber, email: candidate.email?.trim() ?? "" }));
    if (recipients.some((recipient) => recipient.email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient.email))) {
        return sendError(request, reply, { message: "Every Region Conclave participant must have a valid email address.", statusCode: 409 });
    }
    let reserved: Awaited<ReturnType<typeof reserveRegionRealInvitation>>;
    try {
        reserved = await reserveRegionRealInvitation(pg(request), regionCode, admin(request).userId,
            cleanedSubject, cleanedMessage, recipients);
    } catch (cause) {
        if (cause instanceof ConclaveInvitationConflictError) {
            return sendError(request, reply, { message: cause.message, statusCode: 409 });
        }
        throw cause;
    }
    let deliveryRecordFailed = false;
    for (const recipient of reserved.recipients) {
        let delivered = false;
        let deliveryError: string | null = null;
        try {
            const delivery = await emailService.sendEmail(createConclaveInvitationEmail({
                message: cleanedMessage, subject: cleanedSubject, scope: "Region", to: recipient.email,
            }));
            delivered = delivery.delivered;
            if (!delivered) deliveryError = delivery.reason ?? "SMTP is not configured.";
        } catch (cause) {
            request.log.error(cause, "Region Conclave participant invitation failed");
            deliveryError = "Email delivery failed.";
        }
        try {
            await recordRealConclaveInvitationDelivery(pg(request), reserved.sendId,
                recipient.applicationNumber, delivered, deliveryError);
        } catch (cause) {
            request.log.error(cause, "Region Conclave invitation delivery status could not be recorded");
            deliveryRecordFailed = true;
        }
    }
    if (deliveryRecordFailed) {
        return sendError(request, reply, { message: "Invitations were attempted for every Region participant, but some delivery statuses could not be saved. Check delivery before sending again.", statusCode: 500 });
    }
    const invitation = await getRegionInvitationStatus(pg(request), regionCode);
    return sendSuccess(request, reply, {
        data: invitation,
        message: `${invitation?.deliveredCount ?? 0} of ${participants.length} Region participant invitations accepted by the email service.`,
    });
}

export const conclaveController = { downloadRankList, downloadStateRankList, downloadDistrictResultRankList, downloadStateResultRankList, downloadRegionResultRankList, getDistrict, getEligibleStateConclaves, getEligibleDistrictConclaveStates, getEligibleForShortlisting, getEvaluationStatus, getRankCards, getShortlist, confirmShortlist, getDistrictResult, saveDistrictResultMarks, generateDistrictResultRanks, confirmDistrictRegionSelection, confirmDistrictStateSelection, getState, getStateCards, getStateShortlist, confirmStateShortlist, getStateResult, saveStateResultMarks, generateStateResultRanks, confirmStateRegionSelection, getStateStatus, saveDistrict, saveState, sendTestInvitation, sendStateTestInvitation, sendDistrictInvitation, sendStateInvitation, getRegion, saveRegion, getRegionResult, saveRegionResultMarks, generateRegionResultRanks, getRegionInvitations, sendRegionInvitation };
