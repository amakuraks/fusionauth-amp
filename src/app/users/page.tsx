import Link from "next/link";
import { notFound } from "next/navigation";
import { ManagementShell } from "@/components/management-shell";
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

  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="users">
    <div className="breadcrumbs"><Link className="breadcrumb-back" href={`/?tenant=${tenant.id}`}>← Back</Link><Link href={`/?tenant=${tenant.id}`}>Workspace</Link><span>/</span>Users</div>
    <div className="heading-row"><div><p className="eyebrow">TENANT USERS</p><h1>Users</h1>
      <p className="subheading">Accounts in {tenant.name}.</p></div>
      <div className="count-card"><strong>{page.total >= 10000 ? "10,000+" : page.total}</strong><span>Matching users</span></div>
    </div>
    <section className="panel"><div className="panel-heading"><div><h2>User directory</h2><p>Select a user to see registrations and login activity.</p></div></div>
      <form className="filter-bar" method="get"><input type="hidden" name="tenant" value={tenant.id} />
        <label className="search-field"><span>Search identity</span><input type="search" name="q" defaultValue={identity ?? ""} maxLength={100} placeholder="Email, username, or name" /></label>
        <button type="submit">Search</button></form>
      {page.users.length ? <div className="table-wrap"><table><thead><tr><th>User</th><th>Status</th><th>Registrations</th></tr></thead>
        <tbody>{page.users.map((user) => <tr key={user.id}><td><Link className="table-link" href={`/users/${user.id}?tenant=${tenant.id}`}>{userLabel(user)}</Link>
          <span className="cell-sub">{user.id}</span></td><td><span className={user.active === false ? "status inactive" : "status"}>{user.active === false ? "Inactive" : "Active"}</span></td>
          <td>{user.registrations?.length ?? 0}</td></tr>)}</tbody></table></div> : <p className="empty">No users match this search.</p>}
      <div className="pagination"><span>Showing {page.users.length} user{page.users.length === 1 ? "" : "s"} on this page. Search updates may take a moment to appear.</span>
        <div><Link href={firstPageHref}>First page</Link>{page.nextResults && <Link href={`/users?${nextQuery}`}>Next page →</Link>}</div></div>
    </section>
  </ManagementShell>;
}
