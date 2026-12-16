import Link from "next/link";
import { notFound } from "next/navigation";
import { ManagementShell } from "@/components/management-shell";
import { listJobs } from "@/lib/registration-jobs";
import { loadWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tenant?: string }> };

export default async function JobsPage({ searchParams }: Props) {
  const workspace = await loadWorkspace((await searchParams).tenant);
  if (!workspace.selected || !process.env.DATABASE_URL) notFound();
  const jobs = await listJobs(workspace.operator.id, workspace.selected.id);
  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="jobs">
    <div className="breadcrumbs"><Link className="breadcrumb-back" href={`/?tenant=${workspace.selected.id}`}>← Back</Link>
      <Link href={`/?tenant=${workspace.selected.id}`}>Workspace</Link><span>/</span>Jobs</div>
    <p className="eyebrow">BULK OPERATIONS</p><h1>Jobs</h1>
    <p className="subheading">Your recent registration jobs in {workspace.selected.name}.</p>
    <section className="panel section-gap"><div className="panel-heading"><div><h2>Recent jobs</h2><p>Open a job to review each target and download results.</p></div></div>
      {jobs.length ? <div className="table-wrap bounded-list"><table><thead><tr><th>Created</th><th>Operation</th><th>Status</th><th>Job ID</th></tr></thead><tbody>
        {jobs.map((job) => <tr key={job.id}><td>{job.createdAt.toLocaleString()}</td><td>{job.operation}</td><td>{job.status}</td>
          <td><Link className="table-link" href={`/jobs/${job.id}?tenant=${job.tenantId}`}>{job.id}</Link></td></tr>)}</tbody></table></div>
        : <p className="empty">No confirmed registration jobs for this tenant yet. Open an application to plan a bulk registration change.</p>}
    </section>
  </ManagementShell>;
}
