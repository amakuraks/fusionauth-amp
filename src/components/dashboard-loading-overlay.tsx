"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";

type Bounds = { left: number; top: number; width: number };

export function DashboardLoadingOverlay() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const route = `${pathname}?${searchParams.toString()}`;
  const [pending, setPending] = useState(false);
  const [bounds, setBounds] = useState<Bounds>({ left: 0, top: 0, width: 0 });

  useEffect(() => { setPending(false); }, [route]);

  useEffect(() => {
    const show = () => {
      const area = document.querySelector<HTMLElement>(".content");
      if (!area) return;
      const rect = area.getBoundingClientRect();
      setBounds({ left: rect.left, top: Math.max(0, rect.top), width: rect.width });
      setPending(true);
    };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname.endsWith("/results")) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      show();
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener("management:navigation-start", show);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("management:navigation-start", show);
    };
  }, []);

  useEffect(() => {
    if (!pending) return;
    const timeout = window.setTimeout(() => setPending(false), 30_000);
    return () => window.clearTimeout(timeout);
  }, [pending]);

  if (!pending) return null;
  return <div className="fixed bottom-0 z-50 grid place-items-center bg-background/60 p-6 backdrop-blur-[2px]" style={bounds} role="status" aria-live="polite" aria-label="Loading dashboard">
    <div className="flex items-center gap-3 rounded-xl bg-card px-5 py-4 text-sm font-medium shadow-lg ring-1 ring-foreground/10">
      <Spinner className="size-5 text-primary motion-reduce:animate-none" aria-hidden="true" /><span>Loading dashboard…</span>
    </div>
  </div>;
}
