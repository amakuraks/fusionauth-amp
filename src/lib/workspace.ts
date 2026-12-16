import { notFound, redirect } from "next/navigation";
import { getAccess } from "./auth";
import { listTenants } from "./fusionauth";

export async function loadWorkspace(requestedTenant?: string) {
  const access = await getAccess();
  if (access.status === "unauthenticated") redirect("/auth/login");
  if (access.status === "forbidden") redirect("/access-denied");

  const tenants = (await listTenants()).sort((a, b) => a.name.localeCompare(b.name));
  const selected = requestedTenant
    ? tenants.find((tenant) => tenant.id === requestedTenant)
    : tenants[0];
  if (requestedTenant && !selected) notFound();
  return { tenants, selected, operator: access.operator };
}
