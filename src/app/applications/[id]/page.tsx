import Link from "next/link";
import { notFound } from "next/navigation";
import { BulkRegistrationTable } from "@/components/bulk-registration-table";
import { ManagementShell } from "@/components/management-shell";
import { bulkUserRow } from "@/lib/bulk-users";
import { getLoginReport, listAllApplications, searchUsers } from "@/lib/fusionauth";
import { loadWorkspace } from "@/lib/workspace";
import { dateTime, selectedDays } from "@/lib/view";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tenant?: string; days?: string; error?: string }>;
};

export default async function ApplicationPage({ params, searchParams }: Props) {
  const query = await searchParams;
  const workspace = await loadWorkspace(query.tenant);
  if (!workspace.selected) notFound();
  const tenant = workspace.selected;
  const applicationId = (await params).id;
  const applications = await listAllApplications(tenant.id);
  const application = applications.find((item) => item.id === applicationId);
  if (!application) notFound();

  const days = selectedDays(query.days);
  const [unregisteredUsers, registeredUsers, login] = await Promise.all([
    searchUsers({ tenantId: tenant.id, applicationId, registrationStatus: "unregistered" }),
    searchUsers({ tenantId: tenant.id, applicationId, registrationStatus: "registered" }),
    getLoginReport({ applicationId, days }),
  ]);
  const toPage = (users: typeof registeredUsers) => ({
    rows: users.users.map((user) => bulkUserRow(user, applicationId)),
    total: users.total,
    nextResults: users.users.length === 25 ? users.nextResults : undefined,
  });

  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="applications">
    <div className="breadcrumbs"><Link className="breadcrumb-back" href={`/?tenant=${tenant.id}`}>← Back</Link><Link href={`/?tenant=${tenant.id}`}>Workspace</Link><span>/</span>{application.name}</div>
    <div className="heading-row"><div><p className="eyebrow">APPLICATION</p><h1>{application.name}</h1>
      <p className="subheading">Tenant users, application registrations, direct roles, and login activity.</p></div>
      <div className="count-card"><strong>{registeredUsers.total >= 10000 ? "10,000+" : registeredUsers.total}</strong><span>Registered users</span></div>
    </div>
    <section className="metric-row">
      <div className="metric-card"><span>Logins in the last {days} days</span><strong>{login.report.total.toLocaleString()}</strong>
        <small>{dateTime(login.start.getTime())} to {dateTime(login.end.getTime())}. FusionAuth groups counts in its report time zone.</small></div>
      <form className="range-form" method="get"><input type="hidden" name="tenant" value={tenant.id} />
        <label htmlFor="days">Report range</label><select id="days" name="days" defaultValue={String(days)}>
          <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
        </select><button type="submit">Apply</button></form>
    </section>
    {query.error && <p className="form-error" role="alert">{query.error}</p>}
    <BulkRegistrationTable tenantId={tenant.id} tenantName={tenant.name} applicationId={applicationId} applicationName={application.name}
      roles={application.roles?.map((item) => item.name).sort() ?? []}
      initialUnregisteredPage={toPage(unregisteredUsers)} initialRegisteredPage={toPage(registeredUsers)}
      canManage={Boolean(process.env.DATABASE_URL)} />
  </ManagementShell>;
}
