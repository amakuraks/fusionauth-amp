import { notFound } from "next/navigation";
import { BulkRegistrationTable } from "@/components/bulk-registration-table";
import { ManagementShell } from "@/components/management-shell";
import { CountCard, ErrorAlert, LoginMetric, PageHeader } from "@/components/page";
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
  const home = `/?tenant=${tenant.id}`;

  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="applications">
    <PageHeader backHref={home} crumbs={[{ label: "Workspace", href: home }, { label: application.name }]}
      eyebrow="Application" title={application.name}
      description="Tenant users, application registrations, direct roles, and login activity."
      aside={<CountCard value={registeredUsers.total >= 10000 ? "10,000+" : registeredUsers.total} label="Registered users" />} />
    <LoginMetric total={login.report.total} days={days} start={dateTime(login.start.getTime())} end={dateTime(login.end.getTime())}
      hidden={{ tenant: tenant.id }} />
    {query.error && <ErrorAlert className="mb-6">{query.error}</ErrorAlert>}
    <BulkRegistrationTable tenantId={tenant.id} tenantName={tenant.name} applicationId={applicationId} applicationName={application.name}
      roles={application.roles?.map((item) => item.name).sort() ?? []}
      initialUnregisteredPage={toPage(unregisteredUsers)} initialRegisteredPage={toPage(registeredUsers)}
      canManage={Boolean(process.env.DATABASE_URL)} />
  </ManagementShell>;
}
