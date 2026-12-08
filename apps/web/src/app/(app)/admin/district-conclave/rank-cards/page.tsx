import { AdminDistrictConclaveRankCardsPage } from "@/components/admin/pages/admin-district-conclave-rank-cards";

type SearchParams = Promise<{
    districtId?: string | string[];
    stateId?: string | string[];
    edit?: string | string[];
}>;

function positiveId(value: string | string[] | undefined) {
    return typeof value === "string" && /^[1-9]\d*$/.test(value) ? value : "";
}

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
    const params = await searchParams;
    return (
        <AdminDistrictConclaveRankCardsPage
            districtId={positiveId(params.districtId)}
            stateId={positiveId(params.stateId)}
            edit={params.edit === "1"}
        />
    );
}
