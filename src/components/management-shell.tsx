import Link from "next/link";
import type { ReactNode } from "react";
import { TenantSelect } from "./tenant-select";
import { DashboardLoadingOverlay } from "./dashboard-loading-overlay";
import type { Tenant } from "@/lib/fusionauth";

type Props = {
  tenants: Tenant[];
  selected?: Tenant;
  operatorEmail: string;
  section: "overview" | "users" | "applications" | "jobs";
  children: ReactNode;
};

export function ManagementShell({ tenants, selected, operatorEmail, section, children }: Props) {
  const tenantQuery = selected ? `?tenant=${encodeURIComponent(selected.id)}` : "";

  return <main className="shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">F</span><span>Advanced<br />Management</span></div>
      <TenantSelect tenants={tenants} selectedId={selected?.id} />
      <div className="sidebar-section">WORKSPACE</div>
      <nav aria-label="Main navigation" className="sidebar-nav">
        <Link className={section === "overview" || section === "applications" ? "nav-current" : "nav-link"} href={`/${tenantQuery}`}>Overview</Link>
        <Link className={section === "users" ? "nav-current" : "nav-link"} href={`/users${tenantQuery}`}>Users</Link>
        {process.env.DATABASE_URL && <Link className={section === "jobs" ? "nav-current" : "nav-link"} href={`/jobs${tenantQuery}`}>Jobs</Link>}
      </nav>
      <div className="sidebar-bottom"><span className="avatar">{operatorEmail.slice(0, 1).toUpperCase()}</span>
        <span className="operator-email">{operatorEmail}</span>
        <form action="/auth/logout" method="post"><button type="submit" className="text-button">Sign out</button></form>
      </div>
    </aside>
    <div className="content">
      <header className="topbar"><span>Management plane</span><span className="read-only">{process.env.DATABASE_URL ? "REGISTRATION JOBS · STAGE 3" : "READ ONLY · STAGE 2"}</span></header>
      <div className="main-content"><DashboardLoadingOverlay />{children}</div>
    </div>
  </main>;
}
