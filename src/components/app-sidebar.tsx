"use client";

import Link from "next/link";
import { BriefcaseBusiness, LayoutGrid, LogOut, Users } from "lucide-react";
import { TenantSelect } from "./tenant-select";
import { Button } from "@/components/ui/button";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarRail, useSidebar,
} from "@/components/ui/sidebar";
import type { Tenant } from "@/lib/fusionauth";

type Props = {
  tenants: Tenant[];
  selectedId?: string;
  operatorEmail: string;
  section: "overview" | "users" | "applications" | "jobs";
  showJobs: boolean;
};

export function AppSidebar({ tenants, selectedId, operatorEmail, section, showJobs }: Props) {
  const { setOpenMobile } = useSidebar();
  const tenantQuery = selectedId ? `?tenant=${encodeURIComponent(selectedId)}` : "";
  const items = [
    { href: `/${tenantQuery}`, label: "Overview", icon: LayoutGrid, active: section === "overview" || section === "applications" },
    { href: `/users${tenantQuery}`, label: "Users", icon: Users, active: section === "users" },
    ...(showJobs ? [{ href: `/jobs${tenantQuery}`, label: "Jobs", icon: BriefcaseBusiness, active: section === "jobs" }] : []),
  ];

  return <Sidebar>
    <SidebarHeader className="gap-4 p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-9 place-items-center rounded-lg bg-primary text-lg font-bold text-primary-foreground">F</span>
        <span className="text-sm leading-tight font-semibold">Advanced<br />Management</span>
      </div>
      <TenantSelect tenants={tenants} selectedId={selectedId} onNavigate={() => setOpenMobile(false)} />
    </SidebarHeader>
    <SidebarContent>
      <SidebarGroup>
        <SidebarGroupLabel>Workspace</SidebarGroupLabel>
        <SidebarMenu aria-label="Main navigation">
          {items.map((item) => <SidebarMenuItem key={item.label}>
            <SidebarMenuButton asChild isActive={item.active}>
              <Link href={item.href} onClick={() => setOpenMobile(false)}><item.icon />{item.label}</Link>
            </SidebarMenuButton>
          </SidebarMenuItem>)}
        </SidebarMenu>
      </SidebarGroup>
    </SidebarContent>
    <SidebarFooter className="border-t p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-sm font-semibold">{operatorEmail.slice(0, 1).toUpperCase()}</span>
        <span className="min-w-0 flex-1 truncate text-xs font-medium" title={operatorEmail}>{operatorEmail}</span>
        <form action="/auth/logout" method="post">
          <Button type="submit" variant="ghost" size="icon-sm" aria-label="Sign out" title="Sign out"><LogOut /></Button>
        </form>
      </div>
    </SidebarFooter>
    <SidebarRail />
  </Sidebar>;
}
