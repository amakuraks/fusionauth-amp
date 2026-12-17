import Link from "next/link";
import { notFound } from "next/navigation";
import { ManagementShell } from "@/components/management-shell";
import { EmptyState, JobStatusBadge, PageHeader, SectionCard } from "@/components/page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listJobs, operationLabels } from "@/lib/jobs";
import { loadWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tenant?: string }> };

export default async function JobsPage({ searchParams }: Props) {
  const workspace = await loadWorkspace((await searchParams).tenant);
  if (!workspace.selected || !process.env.DATABASE_URL) notFound();
  const jobs = await listJobs(workspace.operator.id, workspace.selected.id);
  const home = `/?tenant=${workspace.selected.id}`;
  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="jobs">
    <PageHeader backHref={home} crumbs={[{ label: "Workspace", href: home }, { label: "Jobs" }]}
      eyebrow="Bulk operations" title="Jobs" description={`Your recent bulk jobs in ${workspace.selected.name}.`} />
    <SectionCard title="Recent jobs" description="Open a job to review each target and download results.">
      {jobs.length ? <Table containerClassName="max-h-[480px] overflow-y-auto">
        <TableHeader className="sticky top-0 z-10 bg-card"><TableRow><TableHead>Created</TableHead><TableHead>Operation</TableHead><TableHead>Status</TableHead><TableHead>Job ID</TableHead></TableRow></TableHeader>
        <TableBody>{jobs.map((job) => <TableRow key={job.id}>
          <TableCell>{job.createdAt.toLocaleString()}</TableCell>
          <TableCell>{operationLabels[job.operation]}</TableCell>
          <TableCell><JobStatusBadge status={job.status} /></TableCell>
          <TableCell><Link className="font-mono text-xs font-medium underline-offset-4 hover:underline" href={`/jobs/${job.id}?tenant=${job.tenantId}`}>{job.id}</Link></TableCell>
        </TableRow>)}</TableBody>
      </Table> : <EmptyState>No confirmed jobs for this tenant yet. Select users on an application or the Users page, or import users from Excel.</EmptyState>}
    </SectionCard>
  </ManagementShell>;
}
