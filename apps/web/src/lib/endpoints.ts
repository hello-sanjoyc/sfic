const api = "/api/v1";

export const endpoints = {
    health: "/health",
    analytics: {
        visit: `${api}/analytics/visit`,
        leave: `${api}/analytics/leave`,
    },
    challenges: {
        list: `${api}/challenges`,
        byId: (id: string) => `${api}/challenges/${id}`,
    },
    common: {
        appSettings: `${api}/common/app-settings`,
        challengeCategories: `${api}/common/challenge-categories`,
        districts: `${api}/common/districts`,
        instituteNames: `${api}/common/institute-names`,
        instituteStats: `${api}/common/institute-stats`,
        instituteTypes: `${api}/common/institute-types`,
        lookups: `${api}/common/lookups`,
        participantCategories: `${api}/common/participant-categories`,
        participantCategoryInstituteTypes: `${api}/common/participant-category-institute-types`,
        states: `${api}/common/states`,
    },
    conclave: {
        eligibleForShortlisting: `${api}/conclave/eligible-for-shortlisting`,
        eligibleStates: `${api}/conclave/states/eligible`,
        eligibleDistrictStates: `${api}/conclave/districts/eligible-states`,
        stateSettings: (stateId: string | number) =>
            `${api}/conclave/states/${stateId}/settings`,
        stateEvaluationStatus: (stateId: string | number) =>
            `${api}/conclave/states/${stateId}/evaluation-status`,
        stateRankCards: (stateId: string | number) =>
            `${api}/conclave/states/${stateId}/rank-cards`,
        stateShortlist: (stateId: string | number) =>
            `${api}/conclave/states/${stateId}/shortlist`,
        stateRankListPdf: (stateId: string | number, category: "junior" | "open") =>
            `${api}/conclave/states/${stateId}/rank-lists/${category}/pdf`,
        stateResult: (stateId: string | number) =>
            `${api}/conclave/states/${stateId}/results`,
        stateResultRankListPdf: (stateId: string | number, category: "junior" | "open") =>
            `${api}/conclave/states/${stateId}/results/rank-lists/${category}/pdf`,
        stateResultMarks: (stateId: string | number) =>
            `${api}/conclave/states/${stateId}/results/marks`,
        stateResultRanks: (stateId: string | number) =>
            `${api}/conclave/states/${stateId}/results/ranks`,
        stateRegionShortlist: (stateId: string | number) =>
            `${api}/conclave/states/${stateId}/results/region-shortlist`,
        stateTestInvitation: (stateId: string | number) =>
            `${api}/conclave/states/${stateId}/invitations/test`,
        stateSendInvitation: (stateId: string | number) =>
            `${api}/conclave/states/${stateId}/invitations/send`,
        districtSettings: (districtId: string | number) =>
            `${api}/conclave/districts/${districtId}/settings`,
        districtRankCards: (districtId: string | number) =>
            `${api}/conclave/districts/${districtId}/rank-cards`,
        districtShortlist: (districtId: string | number) =>
            `${api}/conclave/districts/${districtId}/shortlist`,
        districtResult: (districtId: string | number) =>
            `${api}/conclave/districts/${districtId}/results`,
        districtResultRankListPdf: (districtId: string | number, category: "junior" | "open") =>
            `${api}/conclave/districts/${districtId}/results/rank-lists/${category}/pdf`,
        districtResultMarks: (districtId: string | number) =>
            `${api}/conclave/districts/${districtId}/results/marks`,
        districtResultRanks: (districtId: string | number) =>
            `${api}/conclave/districts/${districtId}/results/ranks`,
        districtRegionShortlist: (districtId: string | number) =>
            `${api}/conclave/districts/${districtId}/results/region-shortlist`,
        districtStateShortlist: (districtId: string | number) =>
            `${api}/conclave/districts/${districtId}/results/state-shortlist`,
        districtRankListPdf: (districtId: string | number, category: "junior" | "open") =>
            `${api}/conclave/districts/${districtId}/rank-lists/${category}/pdf`,
        districtTestInvitation: (districtId: string | number) =>
            `${api}/conclave/districts/${districtId}/invitations/test`,
        districtSendInvitation: (districtId: string | number) =>
            `${api}/conclave/districts/${districtId}/invitations/send`,
        districtEvaluationStatus: (districtId: string | number) =>
            `${api}/conclave/districts/${districtId}/evaluation-status`,
        regionSettings: (regionCode: string) =>
            `${api}/conclave/regions/${encodeURIComponent(regionCode)}/settings`,
        regionResult: (regionCode: string) =>
            `${api}/conclave/regions/${encodeURIComponent(regionCode)}/results`,
        regionResultMarks: (regionCode: string) =>
            `${api}/conclave/regions/${encodeURIComponent(regionCode)}/results/marks`,
        regionResultRanks: (regionCode: string) =>
            `${api}/conclave/regions/${encodeURIComponent(regionCode)}/results/ranks`,
        regionResultRankListPdf: (regionCode: string) =>
            `${api}/conclave/regions/${encodeURIComponent(regionCode)}/results/rank-list/pdf`,
        regionInvitations: (regionCode: string) =>
            `${api}/conclave/regions/${encodeURIComponent(regionCode)}/invitations`,
        regionSendInvitation: (regionCode: string) =>
            `${api}/conclave/regions/${encodeURIComponent(regionCode)}/invitations/send`,
    },
    participants: {
        application: (hash: string) =>
            `${api}/participants/applications/${encodeURIComponent(hash)}`,
        applicationDocumentDownload: (
            hash: string,
            documentId: string | number,
        ) =>
            `${api}/participants/applications/${encodeURIComponent(hash)}/documents/${documentId}/download`,
        applicationDocument: (hash: string, documentId: string | number) =>
            `${api}/participants/applications/${encodeURIComponent(hash)}/documents/${documentId}`,
        applicationDownload: (hash: string) =>
            `${api}/participants/applications/${encodeURIComponent(hash)}/download`,
        applications: `${api}/participants/applications`,
        forgotPassword: `${api}/participants/forgot-password`,
        login: `${api}/participants/login`,
        loginCode: `${api}/participants/login-code`,
        profile: `${api}/participants/profile`,
        profileVerificationLink: `${api}/participants/profile/verification-link`,
        resetPassword: `${api}/participants/reset-password`,
        resendLoginCode: `${api}/participants/resend-login-code`,
        verifyLogin: `${api}/participants/verify-login`,
    },
    jury: {
        adminProfiles: `${api}/jury/admin/profiles`,
        adminProfile: (id: string | number) => `${api}/jury/admin/profiles/${id}`,
        resendInvitation: (id: string | number) => `${api}/jury/admin/profiles/${id}/resend-invitation`,
        adminResetEvaluation: (applicationId: string | number, level: string) =>
            `${api}/jury/admin/applications/${applicationId}/evaluation?level=${encodeURIComponent(level)}`,
        application: (id: string | number) => `${api}/jury/applications/${id}`,
        applicationDocumentDownload: (
            applicationId: string | number,
            documentId: string | number,
        ) =>
            `${api}/jury/applications/${applicationId}/documents/${documentId}/download`,
        applicationDownload: (id: string | number) =>
            `${api}/jury/applications/${id}/download`,
        applicationEvaluation: (id: string | number) =>
            `${api}/jury/applications/${id}/evaluation`,
        applicationEvaluationSubmit: (id: string | number) =>
            `${api}/jury/applications/${id}/evaluation/submit`,
        applications: `${api}/jury/applications`,
        dashboard: `${api}/jury/dashboard`,
        login: `${api}/jury/login`,
        profile: `${api}/jury/profile`,
        profileDocument: (kind: "avatar" | "cv") => `${api}/jury/profile/documents/${kind}`,
        profileDocuments: `${api}/jury/profile/documents`,
        verifyEmail: `${api}/jury/verify-email`,
        verifyLogin: `${api}/jury/verify-login`,
    },
    admin: {
        auditLog: `${api}/admin/audit-log`,
        application: (id: string | number) => `${api}/admin/applications/${id}`,
        applicationDownload: (id: string | number) =>
            `${api}/admin/applications/${id}/download`,
        applicationScoringCard: (id: string | number) =>
            `${api}/admin/applications/${id}/scoring-card`,
        applicationDocumentDownload: (
            applicationId: string | number,
            documentId: string | number,
        ) =>
            `${api}/admin/applications/${applicationId}/documents/${documentId}/download`,
        applicationDocument: (
            applicationId: string | number,
            documentId: string | number,
        ) =>
            `${api}/admin/applications/${applicationId}/documents/${documentId}`,
        applications: `${api}/admin/applications`,
        applicationRankings: `${api}/admin/applications/rankings`,
        dashboardChallengeCategoryCounts: `${api}/admin/dashboard-challenge-category-counts`,
        dashboardCounts: `${api}/admin/dashboard-counts`,
        dashboardDistrictCounts: `${api}/admin/dashboard-district-counts`,
        dashboardJuryCategoryEvaluation: `${api}/admin/dashboard-jury-category-evaluation`,
        dashboardOrganisationTypeCounts: `${api}/admin/dashboard-organisation-type-counts`,
        serverHealth: `${api}/admin/server-health`,
        emailNotificationAnalytics: (id: string | number) =>
            `${api}/admin/email-notifications/${id}/analytics`,
        emailNotification: (id: string | number) =>
            `${api}/admin/email-notifications/${id}`,
        emailNotificationRecipients: (id: string | number) =>
            `${api}/admin/email-notifications/${id}/recipients`,
        emailNotifications: `${api}/admin/email-notifications`,
        login: `${api}/admin/login`,
        pageViewAnalytics: `${api}/admin/page-view-analytics`,
        resendLoginCode: `${api}/admin/resend-login-code`,
        settings: {
            challengeCategories: `${api}/admin/settings/challenge-categories`,
            challengeCategory: (id: string | number) =>
                `${api}/admin/settings/challenge-categories/${id}`,
            configurations: `${api}/admin/settings/configuration`,
            configuration: (key: string) =>
                `${api}/admin/settings/configuration/${encodeURIComponent(key)}`,
            districts: `${api}/admin/settings/districts`,
            district: (id: string | number) =>
                `${api}/admin/settings/districts/${id}`,
            instituteTypes: `${api}/admin/settings/institute-types`,
            instituteType: (id: string | number) =>
                `${api}/admin/settings/institute-types/${id}`,
            participantCategories: `${api}/admin/settings/participant-categories`,
            participantCategory: (id: string | number) =>
                `${api}/admin/settings/participant-categories/${id}`,
            states: `${api}/admin/settings/states`,
            state: (id: string | number) =>
                `${api}/admin/settings/states/${id}`,
            rbac: `${api}/admin/settings/rbac`,
            rbacRule: (id: string | number) =>
                `${api}/admin/settings/rbac/${id}`,
            userRoles: `${api}/admin/settings/user-roles`,
            userRole: (role: string) =>
                `${api}/admin/settings/user-roles/${encodeURIComponent(role)}`,
        },
        user: (id: string | number) => `${api}/admin/users/${id}`,
        users: `${api}/admin/users`,
        verifyLogin: `${api}/admin/verify-login`,
    },
    registrations: {
        create: `${api}/registrations`,
        byId: (id: string) => `${api}/registrations/${id}`,
        resendVerification: (id: string) =>
            `${api}/registrations/${id}/resend-verification`,
        verifyEmail: `${api}/registrations/verify-email`,
        submitProfile: (id: string) => `${api}/registrations/${id}/profile`,
        submitProposal: (id: string) => `${api}/registrations/${id}/proposal`,
    },
} as const;
