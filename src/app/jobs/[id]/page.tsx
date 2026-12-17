import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, RefreshCw, RotateCcw } from "lucide-react";
import { retryRegistrationJobAction } from "@/app/job-actions";
import { ManagementShell } from "@/components/management-shell";
import { ErrorAlert, JobStatusBadge, PageHeader, SectionCard } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getJob, operationLabels } from "@/lib/jobs";
import { listAllApplications } from "@/lib/fusionauth";
import { loadWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ tenant?: string; error?: string }> };

export default async function JobPage({ params, searchParams }: Props) {
  const query = await searchParams;
  const workspace = await loadWorkspace(query.tenant);
  if (!workspace.selected || !process.env.DATABASE_URL) notFound();
  const found = await getJob((await params).id, workspace.operator.id);
  if (!found || found.job.tenantId !== workspace.selected.id) notFound();
  const { job, items } = found;
  const failed = items.filter((item) => item.status === "failed").length;
  const complete = items.filter((item) => ["succeeded", "skipped"].includes(item.status)).length;
  const backHref = `/jobs?tenant=${job.tenantId}`;
  const application = job.applicationId ? (await listAllApplications(job.tenantId)).find((app) => app.id === job.applicationId) : undefined;
  const summary = [
    { label: "Application", value: application?.name ?? job.applicationId ?? "None", mono: !application && Boolean(job.applicationId) },
    ...(["register", "update", "import"].includes(job.operation) ? [{ label: "Requested roles", value: job.roles.join(", ") || "No direct roles" }] : []),
    { label: "Created", value: job.createdAt.toLocaleString() },
  ];

  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="jobs">
    <PageHeader backHref={backHref} crumbs={[{ label: "Jobs", href: backHref }, { label: job.id }]}
      eyebrow="Bulk job"
      title={<span className="flex flex-wrap items-center gap-3"><span>{operationLabels[job.operation]}</span><JobStatusBadge status={job.status} /></span>}
      description={`${complete} completed or skipped · ${failed} failed · ${items.length} total targets`} />
    {query.error && <ErrorAlert className="mb-6">{query.error}</ErrorAlert>}
    <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {summary.map((item) => <Card key={item.label} size="sm" className="gap-1 px-4">
        <span className="text-xs font-medium text-muted-foreground">{item.label}</span>
        <span className={item.mono ? "font-mono text-xs break-all" : "text-sm break-words"}>{item.value}</span>
      </Card>)}
    </div>
    <SectionCard title="Per-user results" description="Successful items are never repeated by retry.">
      <Table containerClassName="max-h-[480px] overflow-y-auto">
        <TableHeader className="sticky top-0 z-10 bg-card"><TableRow>{job.operation === "import" && <TableHead>Row</TableHead>}<TableHead>User</TableHead><TableHead>Status</TableHead><TableHead>Result</TableHead><TableHead>Attempts</TableHead></TableRow></TableHeader>
        <TableBody>{items.map((item) => <TableRow key={item.id}>
          {job.operation === "import" && <TableCell className="font-mono text-xs">{item.rowNumber}</TableCell>}
          <TableCell><div className="font-medium">{item.label}</div>{item.userId && <div className="font-mono text-xs text-muted-foreground">{item.userId}</div>}</TableCell>
          <TableCell><JobStatusBadge status={item.status} /></TableCell>
          <TableCell className="min-w-64 whitespace-normal">{item.result ?? "Awaiting worker"}
            {item.remoteAuditError && <div className="mt-1 text-xs text-muted-foreground">Audit: {item.remoteAuditError}</div>}</TableCell>
          <TableCell>{item.attempts}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </SectionCard>
    <div className="mt-6 flex flex-wrap items-center gap-3">
      <Button asChild variant="outline"><Link href={`/jobs/${job.id}/results?tenant=${job.tenantId}`}><Download />Download results CSV</Link></Button>
      <Button asChild variant="outline"><Link href={`/jobs/${job.id}?tenant=${job.tenantId}`}><RefreshCw />Refresh</Link></Button>
      {failed > 0 && ["partial", "failed"].includes(job.status) && <form action={retryRegistrationJobAction}>
        <input type="hidden" name="jobId" value={job.id} /><input type="hidden" name="tenantId" value={job.tenantId} />
        <Button type="submit"><RotateCcw />Retry failed items</Button></form>}
    </div>
  </ManagementShell>;
}
