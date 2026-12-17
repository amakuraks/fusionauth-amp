import Link from "next/link";
import { notFound } from "next/navigation";
import { FileSpreadsheet } from "lucide-react";
import { BulkUserTable } from "@/components/bulk-user-table";
import { ManagementShell } from "@/components/management-shell";
import { CountCard, ErrorAlert, PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { bulkUserRow } from "@/lib/bulk-users";
import { searchUsers } from "@/lib/fusionauth";
import { loadWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tenant?: string; error?: string }> };

export default async function UsersPage({ searchParams }: Props) {
  const query = await searchParams;
  const workspace = await loadWorkspace(query.tenant);
  if (!workspace.selected) notFound();
  const tenant = workspace.selected;
  const page = await searchUsers({ tenantId: tenant.id });
  const canManage = Boolean(process.env.DATABASE_URL);
  const home = `/?tenant=${tenant.id}`;

  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="users">
    <PageHeader backHref={home} crumbs={[{ label: "Workspace", href: home }, { label: "Users" }]}
      eyebrow="Tenant users" title="Users" description={`Accounts in ${tenant.name}.`}
      aside={<div className="flex flex-wrap items-end gap-3">
        {canManage && <Button asChild variant="outline"><Link href={`/users/import?tenant=${tenant.id}`}><FileSpreadsheet />Import users</Link></Button>}
        <CountCard value={page.total >= 10000 ? "10,000+" : page.total} label="Users" />
      </div>} />
    {query.error && <ErrorAlert className="mb-6">{query.error}</ErrorAlert>}
    <BulkUserTable tenantId={tenant.id} tenantName={tenant.name} status="all" canManage={canManage}
      title="User directory" description={canManage ? "Select users to deactivate or permanently delete, or open a user to see details." : "Select a user to see registrations and login activity."}
      initialPage={{ rows: page.users.map((user) => bulkUserRow(user)), total: page.total, nextResults: page.users.length === 25 ? page.nextResults : undefined }} />
  </ManagementShell>;
}
