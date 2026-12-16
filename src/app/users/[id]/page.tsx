import Link from "next/link";
import { notFound } from "next/navigation";
import { ManagementShell } from "@/components/management-shell";
import { getLoginReport, getUser, listAllApplications, searchLoginRecords } from "@/lib/fusionauth";
import { listUserAudit } from "@/lib/registration-jobs";
import { loadWorkspace } from "@/lib/workspace";
import { dateTime, selectedDays, userLabel } from "@/lib/view";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tenant?: string; days?: string; offset?: string; fromApp?: string }>;
};

export default async function UserPage({ params, searchParams }: Props) {
  const query = await searchParams;
  const workspace = await loadWorkspace(query.tenant);
  if (!workspace.selected) notFound();
  const tenant = workspace.selected;
  const userId = (await params).id;
  const user = await getUser(userId, tenant.id);
  if (!user) notFound();
  const days = selectedDays(query.days);
  const offset = Math.max(0, Math.min(100000, Number.parseInt(query.offset ?? "0", 10) || 0));
  const [applications, login, history, audit] = await Promise.all([
    listAllApplications(tenant.id),
    getLoginReport({ userId, days }),
    searchLoginRecords(userId, offset),
    process.env.DATABASE_URL ? listUserAudit(tenant.id, userId) : Promise.resolve([]),
  ]);
  const applicationNames = new Map(applications.map((app) => [app.id, app.name]));
  const fromApplication = query.fromApp && applicationNames.has(query.fromApp) ? query.fromApp : undefined;
  const backHref = fromApplication
    ? `/applications/${encodeURIComponent(fromApplication)}?tenant=${tenant.id}`
    : `/users?tenant=${tenant.id}`;
  const backLabel = fromApplication ? applicationNames.get(fromApplication) : "Users";
  const historyUrl = (nextOffset: number) => {
    const params = new URLSearchParams({ tenant: tenant.id, days: String(days), offset: String(nextOffset) });
    if (fromApplication) params.set("fromApp", fromApplication);
    return `/users/${encodeURIComponent(userId)}?${params}`;
  };

  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="users">
    <div className="breadcrumbs"><Link className="breadcrumb-back" href={backHref}>← Back</Link><Link href={backHref}>{backLabel}</Link><span>/</span>{userLabel(user)}</div>
    <div className="heading-row"><div><p className="eyebrow">USER PROFILE</p><h1>{userLabel(user)}</h1>
      <p className="subheading">{user.id}</p></div><span className={user.active === false ? "status inactive" : "status"}>{user.active === false ? "Inactive" : "Active"}</span></div>
    <section className="metric-row"><div className="metric-card"><span>Logins in the last {days} days</span><strong>{login.report.total.toLocaleString()}</strong>
      <small>{dateTime(login.start.getTime())} to {dateTime(login.end.getTime())}. FusionAuth groups counts in its report time zone.</small></div>
      <form className="range-form" method="get"><input type="hidden" name="tenant" value={tenant.id} />
        {fromApplication && <input type="hidden" name="fromApp" value={fromApplication} />}
        <label htmlFor="days">Report range</label><select id="days" name="days" defaultValue={String(days)}>
          <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
        </select><button type="submit">Apply</button></form></section>
    <section className="panel section-gap"><div className="panel-heading"><div><h2>Application registrations</h2><p>Direct roles assigned to this user.</p></div></div>
      {user.registrations?.length ? <div className="table-wrap"><table><thead><tr><th>Application</th><th>Direct roles</th><th>Last login</th></tr></thead>
        <tbody>{user.registrations.map((registration) => <tr key={registration.applicationId}><td><Link className="table-link" href={`/applications/${registration.applicationId}?tenant=${tenant.id}`}>
          {applicationNames.get(registration.applicationId) ?? registration.applicationId}</Link></td>
          <td>{registration.roles?.length ? registration.roles.join(", ") : "No direct roles"}</td><td>{dateTime(registration.lastLoginInstant)}</td></tr>)}</tbody></table></div>
        : <p className="empty">This user has no application registrations.</p>}
    </section>
    <section className="panel section-gap"><div className="panel-heading"><div><h2>Login history</h2><p>Retained FusionAuth login records for this user.</p></div></div>
      {history.records.length ? <div className="table-wrap bounded-list"><table><thead><tr><th>Time</th><th>Application</th><th>IP address</th></tr></thead>
        <tbody>{history.records.map((record, index) => <tr key={`${record.instant}-${index}`}><td>{dateTime(record.instant)}</td>
          <td>{applicationNames.get(record.applicationId) ?? record.applicationName ?? record.applicationId}</td><td>{record.ipAddress ?? "—"}</td></tr>)}</tbody></table></div>
        : <p className="empty">No retained login records on this page.</p>}
      <div className="pagination"><span>Showing {history.records.length} record{history.records.length === 1 ? "" : "s"} on this page.</span><div>
        {offset > 0 && <Link href={historyUrl(Math.max(0, offset - 20))}>← Previous</Link>}
        {history.hasNext && <Link href={historyUrl(offset + 20)}>Next →</Link>}</div></div>
    </section>
    <section className="panel section-gap"><div className="panel-heading"><div><h2>Change audit</h2><p>Operations performed through this management plane.</p></div></div>
      {audit.length ? <div className="table-wrap bounded-list"><table><thead><tr><th>Time</th><th>Operator</th><th>Change</th><th>Outcome</th></tr></thead>
        <tbody>{audit.map((event) => <tr key={event.id}><td>{dateTime(event.createdAt.getTime())}</td>
          <td>{event.actorEmail}</td><td>{event.action} · {applicationNames.get(event.applicationId ?? "") ?? event.applicationId}
            <span className="cell-sub">{event.beforeRoles?.join(", ") || "No roles"} → {event.afterRoles?.join(", ") || "No roles"}</span></td>
          <td>{event.outcome}<span className="cell-sub">{event.detail}</span></td></tr>)}</tbody></table></div>
        : <div className="bounded-list"><p className="empty">No management plane changes recorded for this user.</p></div>}</section>
  </ManagementShell>;
}
