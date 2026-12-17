import Link from "next/link";
import { notFound } from "next/navigation";
import { Search } from "lucide-react";
import { ManagementShell } from "@/components/management-shell";
import { CountCard, EmptyState, PageHeader, Pagination, SectionCard, StatusBadge } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { searchUsers } from "@/lib/fusionauth";
import { loadWorkspace } from "@/lib/workspace";
import { userLabel } from "@/lib/view";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tenant?: string; q?: string; cursor?: string }> };

export default async function UsersPage({ searchParams }: Props) {
  const query = await searchParams;
  const workspace = await loadWorkspace(query.tenant);
  if (!workspace.selected) notFound();
  const tenant = workspace.selected;
  const identity = query.q?.trim().slice(0, 100) || undefined;
  const page = await searchUsers({ tenantId: tenant.id, identity, cursor: query.cursor });
  const nextQuery = new URLSearchParams({ tenant: tenant.id });
  if (identity) nextQuery.set("q", identity);
  const firstPageHref = `/users?${nextQuery}`;
  if (page.nextResults) nextQuery.set("cursor", page.nextResults);
  const home = `/?tenant=${tenant.id}`;

  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="users">
    <PageHeader backHref={home} crumbs={[{ label: "Workspace", href: home }, { label: "Users" }]}
      eyebrow="Tenant users" title="Users" description={`Accounts in ${tenant.name}.`}
      aside={<CountCard value={page.total >= 10000 ? "10,000+" : page.total} label="Matching users" />} />
    <SectionCard title="User directory" description="Select a user to see registrations and login activity."
      action={<form className="flex gap-2" method="get" role="search">
        <input type="hidden" name="tenant" value={tenant.id} />
        <Input type="search" name="q" aria-label="Search identity" className="min-w-0 flex-1 lg:w-64" defaultValue={identity ?? ""} maxLength={100} placeholder="Email, username, or name" />
        <Button type="submit"><Search />Search</Button>
      </form>}>
      {page.users.length ? <Table>
        <TableHeader><TableRow><TableHead>User</TableHead><TableHead>Status</TableHead><TableHead>Registrations</TableHead></TableRow></TableHeader>
        <TableBody>{page.users.map((user) => <TableRow key={user.id}>
          <TableCell><Link className="font-medium underline-offset-4 hover:underline" href={`/users/${user.id}?tenant=${tenant.id}`}>{userLabel(user)}</Link>
            <div className="font-mono text-xs text-muted-foreground">{user.id}</div></TableCell>
          <TableCell><StatusBadge active={user.active !== false} /></TableCell>
          <TableCell>{user.registrations?.length ?? 0}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : <EmptyState>No users match this search.</EmptyState>}
      <Pagination summary={`Showing ${page.users.length} user${page.users.length === 1 ? "" : "s"} on this page. Search updates may take a moment to appear.`}>
        <Button asChild variant="outline" size="sm"><Link href={firstPageHref}>First page</Link></Button>
        {page.nextResults && <Button asChild variant="outline" size="sm"><Link href={`/users?${nextQuery}`}>Next page</Link></Button>}
      </Pagination>
    </SectionCard>
  </ManagementShell>;
}
