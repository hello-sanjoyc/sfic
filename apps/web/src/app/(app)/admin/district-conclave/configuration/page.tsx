import { AdminDistrictConclavePage } from "@/components/admin/pages/admin-district-conclave";

type LocationSearchParams = Promise<{
  stateId?: string | string[];
  districtId?: string | string[];
}>;

function positiveId(value: string | string[] | undefined) {
  return typeof value === "string" && /^[1-9]\d*$/.test(value) ? value : "";
}

export default async function Page({ searchParams }: { searchParams: LocationSearchParams }) {
  const params = await searchParams;
  return (
    <AdminDistrictConclavePage
      initialDistrictId={positiveId(params.districtId)}
      initialStateId={positiveId(params.stateId)}
      mode="configuration"
    />
  );
}
