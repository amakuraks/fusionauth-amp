"use client";

import { useRouter } from "next/navigation";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { Tenant } from "@/lib/fusionauth";

type Props = { tenants: Tenant[]; selectedId?: string; onNavigate?: () => void };

export function TenantSelect({ tenants, selectedId, onNavigate }: Props) {
  const router = useRouter();

  return <div className="grid gap-1.5">
    <label htmlFor="tenant-select" className="text-xs font-medium text-muted-foreground">Current tenant</label>
    <NativeSelect
      id="tenant-select"
      className="w-full"
      value={selectedId ?? ""}
      onChange={(event) => {
        window.dispatchEvent(new Event("management:navigation-start"));
        onNavigate?.();
        router.push(`/?tenant=${encodeURIComponent(event.target.value)}`);
      }}
      disabled={tenants.length === 0}
    >
      {tenants.length === 0 && <NativeSelectOption value="">No tenants</NativeSelectOption>}
      {tenants.map((tenant) => <NativeSelectOption key={tenant.id} value={tenant.id}>{tenant.name}</NativeSelectOption>)}
    </NativeSelect>
  </div>;
}
