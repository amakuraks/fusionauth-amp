import Link from "next/link";
import { notFound } from "next/navigation";
import { retryRegistrationJobAction } from "@/app/registration-actions";
import { ManagementShell } from "@/components/management-shell";
import { getJob } from "@/lib/registration-jobs";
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

  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="jobs">
    <div className="breadcrumbs"><Link className="breadcrumb-back" href={backHref}>← Back</Link><Link href={backHref}>Jobs</Link><span>/</span>{job.id}</div>
    <p className="eyebrow">REGISTRATION JOB</p><h1>{job.operation} · {job.status}</h1>
    <p className="subheading">{complete} completed or skipped · {failed} failed · {items.length} total targets</p>
    {query.error && <p className="form-error" role="alert">{query.error}</p>}
    <div className="preview-summary"><div><strong>Application</strong><span>{job.applicationId}</span></div>
      <div><strong>Requested roles</strong><span>{job.roles.join(", ") || "No direct roles"}</span></div>
      <div><strong>Created</strong><span>{job.createdAt.toLocaleString()}</span></div></div>
    <section className="panel section-gap"><div className="panel-heading"><div><h2>Per-user results</h2><p>Successful items are never repeated by retry.</p></div></div>
      <div className="table-wrap bounded-list"><table><thead><tr><th>User</th><th>Status</th><th>Result</th><th>Attempts</th></tr></thead><tbody>
        {items.map((item) => <tr key={item.id}><td>{item.label}<span className="cell-sub">{item.userId}</span></td>
          <td>{item.status}</td><td>{item.result ?? "Awaiting worker"}{item.remoteAuditError && <span className="cell-sub">Audit: {item.remoteAuditError}</span>}</td>
          <td>{item.attempts}</td></tr>)}</tbody></table></div></section>
    <div className="action-row"><Link className="secondary-link" href={`/jobs/${job.id}/results?tenant=${job.tenantId}`}>Download results CSV</Link>
      <Link className="secondary-link" href={`/jobs/${job.id}?tenant=${job.tenantId}`}>Refresh</Link>
      {failed > 0 && ["partial", "failed"].includes(job.status) && <form action={retryRegistrationJobAction}>
        <input type="hidden" name="jobId" value={job.id} /><input type="hidden" name="tenantId" value={job.tenantId} />
        <button type="submit">Retry failed items</button></form>}</div>
  </ManagementShell>;
}
