"use client";

import { useRouter } from "next/navigation";
import type { Tenant } from "@/lib/fusionauth";

export function TenantSelect({ tenants, selectedId }: { tenants: Tenant[]; selectedId?: string }) {
  const router = useRouter();

  return <div className="tenant-control">
    <label htmlFor="tenant-select">CURRENT TENANT</label>
    <select
      id="tenant-select"
      value={selectedId ?? ""}
      onChange={(event) => {
        window.dispatchEvent(new Event("management:navigation-start"));
        router.push(`/?tenant=${encodeURIComponent(event.target.value)}`);
      }}
      disabled={tenants.length === 0}
    >
      {tenants.length === 0 && <option value="">No tenants</option>}
      {tenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
    </select>
  </div>;
}
