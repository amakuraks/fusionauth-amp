"use client";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  // Production replaces server error messages with a generic one; the digest matches the server log entry.
  const detail = error instanceof globalThis.Error ? error.message : null;
  const digest = error instanceof globalThis.Error ? (error as { digest?: string }).digest : undefined;
  return <main className="centered"><section className="notice">
    <span className="eyebrow">Data unavailable</span>
    <h1>Could not load this view</h1>
    {detail && <p className="form-error" role="alert">{detail}</p>}
    {digest && <p>Reference <code>{digest}</code>: the server log has the full error.</p>}
    <p>Check the FusionAuth connection and the API key's permissions, then try again.</p>
    <button type="button" onClick={() => retry()}>Try again</button>
  </section></main>;
}
