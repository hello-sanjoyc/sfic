import { AdminDistrictConclaveResultPage } from "@/components/admin/pages/admin-district-conclave-result";

type SearchParams = Promise<{
    districtId?: string | string[];
    stateId?: string | string[];
}>;

function positiveId(value: string | string[] | undefined) {
    return typeof value === "string" && /^[1-9]\d*$/.test(value) ? value : "";
}

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
    const params = await searchParams;
    const stateId = positiveId(params.stateId);
    const districtId = positiveId(params.districtId);
    return <AdminDistrictConclaveResultPage districtId={districtId} stateId={stateId} />;
}
