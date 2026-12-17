import type { ReactNode } from "react";
import { AppSidebar } from "./app-sidebar";
import { DashboardLoadingOverlay } from "./dashboard-loading-overlay";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import type { Tenant } from "@/lib/fusionauth";

type Props = {
  tenants: Tenant[];
  selected?: Tenant;
  operatorEmail: string;
  section: "overview" | "users" | "applications" | "jobs";
  children: ReactNode;
};

export function ManagementShell({ tenants, selected, operatorEmail, section, children }: Props) {
  return <SidebarProvider>
    <AppSidebar tenants={tenants} selectedId={selected?.id} operatorEmail={operatorEmail} section={section}
      showJobs={Boolean(process.env.DATABASE_URL)} />
    <SidebarInset className="content relative min-w-0">
      {/* Phones and narrow tablets get a slim bar to open the sidebar drawer. */}
      <div className="sticky top-0 z-20 flex h-12 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur md:hidden">
        <SidebarTrigger />
        <span className="truncate text-sm font-semibold">{selected?.name ?? "Advanced Management"}</span>
      </div>
      <DashboardLoadingOverlay />
      <div className="mx-auto w-full max-w-6xl p-4 sm:p-6 lg:p-8">{children}</div>
    </SidebarInset>
  </SidebarProvider>;
}
