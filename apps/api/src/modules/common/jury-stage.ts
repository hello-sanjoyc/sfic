const STATE_CODES: Record<string, string> = {
    bihar: "BI",
    jharkhand: "JH",
    "west bengal": "WB",
};

export function juryStateCode(stateName: string) {
    return STATE_CODES[stateName.trim().toLowerCase()] ?? null;
}

export function isDistrictEvaluationEnabled(settings: Record<string, string>, stateCode: string) {
    return settings[`JURY_DISTRICT_EVALUATION_${stateCode}`]?.trim().toLowerCase() === "true";
}

export function juryEvaluationStartDate(settings: Record<string, string>, stateCode: string) {
    if (!isDistrictEvaluationEnabled(settings, stateCode)) return null;
    const value = settings[`JURY_DISTRICT_EVALUATION_START_DATE_${stateCode}`]?.trim();
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}
