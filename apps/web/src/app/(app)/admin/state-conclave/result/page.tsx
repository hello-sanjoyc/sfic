import { AdminDistrictConclaveResultPage } from "@/components/admin/pages/admin-district-conclave-result";

type SearchParams = Promise<{ stateId?: string | string[] }>;

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const stateId = typeof params.stateId === "string" && /^[1-9]\d*$/.test(params.stateId) ? params.stateId : "";
  return <AdminDistrictConclaveResultPage districtId="" stateId={stateId} scope="state" />;
}
