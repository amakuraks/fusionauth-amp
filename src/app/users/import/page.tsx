import { notFound } from "next/navigation";
import { ImportUsers } from "@/components/import-users";
import { ManagementShell } from "@/components/management-shell";
import { ErrorAlert, PageHeader } from "@/components/page";
import { listApplications } from "@/lib/fusionauth";
import { maxImportRows } from "@/lib/jobs";
import { loadWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tenant?: string; error?: string }> };

export default async function ImportUsersPage({ searchParams }: Props) {
  const query = await searchParams;
  const workspace = await loadWorkspace(query.tenant);
  if (!workspace.selected || !process.env.DATABASE_URL) notFound();
  const tenant = workspace.selected;
  const applications = (await listApplications(tenant.id)).sort((a, b) => a.name.localeCompare(b.name));
  const usersHref = `/users?tenant=${tenant.id}`;

  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="users">
    <PageHeader backHref={usersHref} crumbs={[{ label: "Users", href: usersHref }, { label: "Import" }]}
      eyebrow="Excel import" title="Import new users"
      description={`Create up to ${maxImportRows} new users in ${tenant.name} from the .xlsx template. Existing users are skipped, never updated.`} />
    {query.error && <ErrorAlert className="mb-6">{query.error}</ErrorAlert>}
    <ImportUsers tenantId={tenant.id} tenantName={tenant.name}
      applications={applications.map((app) => ({ id: app.id, name: app.name, roles: app.roles?.map((role) => role.name).sort() ?? [] }))} />
  </ManagementShell>;
}
