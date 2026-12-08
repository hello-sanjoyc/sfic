import { AdminDistrictConclaveRankCardsPage } from "@/components/admin/pages/admin-district-conclave-rank-cards";

type SearchParams = Promise<{ stateId?: string | string[]; edit?: string | string[] }>;

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const stateId = typeof params.stateId === "string" && /^[1-9]\d*$/.test(params.stateId) ? params.stateId : "";
  return <AdminDistrictConclaveRankCardsPage districtId="" stateId={stateId} scope="state" edit={params.edit === "1"} />;
}
