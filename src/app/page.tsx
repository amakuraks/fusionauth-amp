import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ManagementShell } from "@/components/management-shell";
import { CountCard, EmptyState, PageHeader, SectionCard } from "@/components/page";
import { Badge } from "@/components/ui/badge";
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
    <PageHeader crumbs={[{ label: "Workspace" }, { label: workspace.selected?.name ?? "No tenant" }]}
      eyebrow="Tenant overview" title={workspace.selected?.name ?? "No tenants found"}
      description="Applications available in this FusionAuth tenant."
      aside={<CountCard value={applications.length} label="Applications" />} />
    <SectionCard title="Applications" description="Select an application to see its users and login activity.">
      {applications.length ? <ul className="divide-y">{applications.map((app) => <li key={app.id}>
        <Link className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-muted/50 sm:gap-4"
          href={`/applications/${encodeURIComponent(app.id)}?tenant=${encodeURIComponent(workspace.selected!.id)}`}>
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent font-semibold text-accent-foreground">{app.name.slice(0, 1).toUpperCase()}</span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate font-medium">{app.name}</span>
            <span className="truncate font-mono text-xs text-muted-foreground">{app.id}</span>
          </span>
          <Badge variant="outline" className="shrink-0">{app.roles?.length ?? 0} roles</Badge>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Link>
      </li>)}</ul> : <EmptyState>No applications are available in this tenant.</EmptyState>}
    </SectionCard>
  </ManagementShell>;
}
