import assert from "node:assert/strict";
import { test } from "node:test";
import { juryEvaluationStartDate } from "../common/jury-stage.js";
import { applyRecommendationRule, getJuryAccess, type LoadedJuryScope } from "./jury.evaluation.js";
import type { Pool } from "./jury.dashboard.js";

const past = new Date(Date.now() - 60_000).toISOString();
const future = new Date(Date.now() + 60_000).toISOString();

function jury(scope: "District" | "State" | "Region") {
    return {
        jury: { scope, state_name: "West Bengal", district_id: scope === "District" ? "1" : null },
    } as LoadedJuryScope;
}

test("Region profiles do not open jury evaluations", async () => {
    const pg: Pool = { async query() { throw new Error("Region access must not query state deadlines."); } };
    const access = await getJuryAccess(pg, jury("Region"));
    assert.equal(access.level, "Region");
    assert.equal(access.isOpen, false);
    assert.match(access.message, /not configured/);
});

function settingsPool(settings: Record<string, string>): Pool {
    return {
        async query<T>(sql: string) {
            if (sql.includes("FROM public.conclave_settings")) return { rows: [] as T[] };
            return {
                rows: Object.entries(settings).map(([setting_key, setting_value]) => ({ setting_key, setting_value })) as T[],
            };
        },
    };
}

test("state juries evaluate directly when district evaluation is disabled", async () => {
    const pg = settingsPool({
        JURY_DISTRICT_EVALUATION_WB: "false",
        JURY_DISTRICT_EVALUATION_SUBMIT_DATE_WB: future,
        JURY_STATE_EVALUATION_SUBMIT_DATE_WB: future,
    });
    const state = await getJuryAccess(pg, jury("State"));
    const district = await getJuryAccess(pg, jury("District"));
    assert.equal(state.isOpen, true);
    assert.equal(state.deadline?.toISOString(), future);
    assert.equal(district.isOpen, false);
});

test("state juries wait for district screening only when it is enabled", async () => {
    const pg = settingsPool({
        JURY_DISTRICT_EVALUATION_WB: "true",
        JURY_DISTRICT_EVALUATION_SUBMIT_DATE_WB: future,
        JURY_STATE_EVALUATION_SUBMIT_DATE_WB: future,
    });
    assert.equal((await getJuryAccess(pg, jury("District"))).isOpen, true);
    assert.equal((await getJuryAccess(pg, jury("State"))).isOpen, false);
});

test("a false or unset district flag ignores a future state start date", async () => {
    for (const flag of ["false", undefined]) {
        const settings = {
            ...(flag ? { JURY_DISTRICT_EVALUATION_WB: flag } : {}),
            JURY_STATE_EVALUATION_START_DATE_WB: future,
            JURY_STATE_EVALUATION_SUBMIT_DATE_WB: future,
        };
        const pg = settingsPool(settings);
        const state = await getJuryAccess(pg, jury("State"));
        assert.equal(state.isOpen, true);
        assert.equal(state.startDate, null);
        assert.equal((await getJuryAccess(pg, jury("District"))).isOpen, false);
        assert.equal(juryEvaluationStartDate(settings, "WB"), null);
    }
});

test("state jury submission closes on its own deadline", async () => {
    const pg = settingsPool({
        JURY_DISTRICT_EVALUATION_WB: "false",
        JURY_DISTRICT_EVALUATION_SUBMIT_DATE_WB: future,
        JURY_STATE_EVALUATION_START_DATE_WB: future,
        JURY_STATE_EVALUATION_SUBMIT_DATE_WB: past,
    });
    const state = await getJuryAccess(pg, jury("State"));
    assert.equal(state.isOpen, true);
    assert.equal(state.isSubmissionClosed, true);
    assert.equal(state.deadline?.toISOString(), past);
});

test("state juries can start after an enabled district deadline passes", async () => {
    const pg = settingsPool({
        JURY_DISTRICT_EVALUATION_WB: "true",
        JURY_DISTRICT_EVALUATION_SUBMIT_DATE_WB: past,
        JURY_STATE_EVALUATION_SUBMIT_DATE_WB: future,
    });
    const state = await getJuryAccess(pg, jury("State"));
    assert.equal(state.isOpen, true);
    assert.equal(state.isSubmissionClosed, false);
});

test("complete scores select the recommendation at the 50-point boundary", () => {
    const scores = (lastScore: number) => Array.from({ length: 10 }, (_, index) =>
        [`criterion-${index}`, index === 9 ? lastScore : 5] as [string, number]);

    assert.equal(applyRecommendationRule({ comments: "", recommendation: "Recommend", scores: scores(4.99) }).draft.recommendation, "Reject");
    assert.equal(applyRecommendationRule({ comments: "", recommendation: "Reject", scores: scores(5) }).draft.recommendation, "Recommend");
    assert.equal(applyRecommendationRule({ comments: "", recommendation: "Review", scores: scores(7.5) }).draft.recommendation, "Recommend");
});

test("incomplete scores retain the draft recommendation", () => {
    const scores = Array.from({ length: 9 }, (_, index) => [`criterion-${index}`, 5] as [string, number]);
    assert.equal(applyRecommendationRule({ comments: "", recommendation: null, scores }).draft.recommendation, null);
});
