import Link from "next/link";
import { notFound } from "next/navigation";
import { ManagementShell } from "@/components/management-shell";
import { EmptyState, LoginMetric, PageHeader, Pagination, SectionCard, StatusBadge } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getLoginReport, getUser, listAllApplications, searchLoginRecords } from "@/lib/fusionauth";
import { listUserAudit, operationLabels, type JobOperation } from "@/lib/jobs";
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
  const backLabel = (fromApplication ? applicationNames.get(fromApplication) : undefined) ?? "Users";
  const historyUrl = (nextOffset: number) => {
    const params = new URLSearchParams({ tenant: tenant.id, days: String(days), offset: String(nextOffset) });
    if (fromApplication) params.set("fromApp", fromApplication);
    return `/users/${encodeURIComponent(userId)}?${params}`;
  };

  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="users">
    <PageHeader backHref={backHref} crumbs={[{ label: backLabel, href: backHref }, { label: userLabel(user) }]}
      eyebrow="User profile" title={userLabel(user)} description={<span className="font-mono text-xs">{user.id}</span>}
      aside={<StatusBadge active={user.active !== false} />} />
    <LoginMetric total={login.report.total} days={days} start={dateTime(login.start.getTime())} end={dateTime(login.end.getTime())}
      hidden={{ tenant: tenant.id, fromApp: fromApplication }} />
    <div className="grid gap-6">
      <SectionCard title="Application registrations" description="Direct roles assigned to this user.">
        {user.registrations?.length ? <Table>
          <TableHeader><TableRow><TableHead>Application</TableHead><TableHead>Direct roles</TableHead><TableHead>Last login</TableHead></TableRow></TableHeader>
          <TableBody>{user.registrations.map((registration) => <TableRow key={registration.applicationId}>
            <TableCell><Link className="font-medium underline-offset-4 hover:underline" href={`/applications/${registration.applicationId}?tenant=${tenant.id}`}>
              {applicationNames.get(registration.applicationId) ?? registration.applicationId}</Link></TableCell>
            <TableCell className="whitespace-normal">{registration.roles?.length ? registration.roles.join(", ") : "No direct roles"}</TableCell>
            <TableCell>{dateTime(registration.lastLoginInstant)}</TableCell>
          </TableRow>)}</TableBody>
        </Table> : <EmptyState>This user has no application registrations.</EmptyState>}
      </SectionCard>
      <SectionCard title="Login history" description="Retained FusionAuth login records for this user.">
        {history.records.length ? <Table containerClassName="max-h-[360px] overflow-y-auto">
          <TableHeader className="sticky top-0 z-10 bg-card"><TableRow><TableHead>Time</TableHead><TableHead>Application</TableHead><TableHead>IP address</TableHead></TableRow></TableHeader>
          <TableBody>{history.records.map((record, index) => <TableRow key={`${record.instant}-${index}`}>
            <TableCell>{dateTime(record.instant)}</TableCell>
            <TableCell>{applicationNames.get(record.applicationId) ?? record.applicationName ?? record.applicationId}</TableCell>
            <TableCell className="font-mono text-xs">{record.ipAddress ?? "—"}</TableCell>
          </TableRow>)}</TableBody>
        </Table> : <EmptyState>No retained login records on this page.</EmptyState>}
        <Pagination summary={`Showing ${history.records.length} record${history.records.length === 1 ? "" : "s"} on this page.`}>
          {offset > 0 && <Button asChild variant="outline" size="sm"><Link href={historyUrl(Math.max(0, offset - 20))}>Previous</Link></Button>}
          {history.hasNext && <Button asChild variant="outline" size="sm"><Link href={historyUrl(offset + 20)}>Next</Link></Button>}
        </Pagination>
      </SectionCard>
      <SectionCard title="Change audit" description="Operations performed through this management plane.">
        {audit.length ? <Table containerClassName="max-h-[360px] overflow-y-auto">
          <TableHeader className="sticky top-0 z-10 bg-card"><TableRow><TableHead>Time</TableHead><TableHead>Operator</TableHead><TableHead>Change</TableHead><TableHead>Outcome</TableHead></TableRow></TableHeader>
          <TableBody>{audit.map((event) => <TableRow key={event.id}>
            <TableCell>{dateTime(event.createdAt.getTime())}</TableCell>
            <TableCell>{event.actorEmail}</TableCell>
            <TableCell className="whitespace-normal">{operationLabels[event.action as JobOperation] ?? event.action}
              {event.applicationId && <> · {applicationNames.get(event.applicationId) ?? event.applicationId}</>}
              {["register", "update", "unregister"].includes(event.action) && <div className="text-xs text-muted-foreground">
                {event.beforeRoles?.join(", ") || "No roles"} → {event.afterRoles?.join(", ") || "No roles"}</div>}</TableCell>
            <TableCell className="min-w-48 whitespace-normal">{event.outcome}<div className="text-xs text-muted-foreground">{event.detail}</div></TableCell>
          </TableRow>)}</TableBody>
        </Table> : <EmptyState>No management plane changes recorded for this user.</EmptyState>}
      </SectionCard>
    </div>
  </ManagementShell>;
}
