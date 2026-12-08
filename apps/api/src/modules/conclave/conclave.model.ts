export type ConclaveSettingsInput = {
    conclaveDate: string;
    capacity: number;
    venue: string;
    reportingTime: string;
    contactPerson: string;
    contactNumber: string;
    juryEvaluationDeadline: string;
    additionalInstructions: string;
};

export type ConclaveSettings = Omit<ConclaveSettingsInput, "capacity"> & {
    capacity: number;
};

export type RegionConclaveSettingsInput = Omit<ConclaveSettingsInput, "juryEvaluationDeadline">;
