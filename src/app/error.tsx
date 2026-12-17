"use client";

import { ErrorAlert, NoticePage } from "@/components/page";
import { Button } from "@/components/ui/button";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  // Production replaces server error messages with a generic one; the digest matches the server log entry.
  const detail = error instanceof globalThis.Error ? error.message : null;
  const digest = error instanceof globalThis.Error ? (error as { digest?: string }).digest : undefined;
  return <NoticePage eyebrow="Data unavailable" title="Could not load this view">
    {detail && <ErrorAlert>{detail}</ErrorAlert>}
    {digest && <p className="text-sm text-muted-foreground">Reference <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{digest}</code>: the server log has the full error.</p>}
    <p className="text-sm text-muted-foreground">Check the FusionAuth connection and the API key&apos;s permissions, then try again.</p>
    <div><Button type="button" onClick={() => retry()}>Try again</Button></div>
  </NoticePage>;
}
