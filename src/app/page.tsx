import Link from "next/link";
import { ManagementShell } from "@/components/management-shell";
import { listApplications } from "@/lib/fusionauth";
import { loadWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tenant?: string }> };

export default async function Home({ searchParams }: Props) {
  const workspace = await loadWorkspace((await searchParams).tenant);
  const applications = workspace.selected
    ? (await listApplications(workspace.selected.id)).sort((a, b) => a.name.localeCompare(b.name))
    : [];

  return <ManagementShell {...workspace} operatorEmail={workspace.operator.email} section="overview">
    <div className="breadcrumbs">Workspace <span>/</span> {workspace.selected?.name ?? "No tenant"}</div>
    <div className="heading-row"><div><p className="eyebrow">TENANT OVERVIEW</p><h1>{workspace.selected?.name ?? "No tenants found"}</h1>
      <p className="subheading">Applications available in this FusionAuth tenant.</p></div>
      <div className="count-card"><strong>{applications.length}</strong><span>Applications</span></div>
    </div>
    <section className="panel" aria-label="Applications">
      <div className="panel-heading"><div><h2>Applications</h2><p>Select an application to see its users and login activity.</p></div></div>
      {applications.length ? <div className="app-list">{applications.map((app) => <Link
        className="app-row interactive-row"
        href={`/applications/${encodeURIComponent(app.id)}?tenant=${encodeURIComponent(workspace.selected!.id)}`}
        key={app.id}
      >
        <span className="app-icon">{app.name.slice(0, 1).toUpperCase()}</span>
        <div className="app-description"><strong>{app.name}</strong><span>{app.id}</span>
          </div>
        <span className="role-count">{app.roles?.length ?? 0} roles</span>
        <span className="row-arrow" aria-hidden="true">→</span>
      </Link>)}</div> : <p className="empty">No applications are available in this tenant.</p>}
    </section>
  </ManagementShell>;
}
