"use client";

export default function Error({ retry }: { retry: () => void }) {
  return <main className="centered"><section className="notice">
    <span className="eyebrow">Data unavailable</span>
    <h1>Could not load this view</h1>
    <p>Check the FusionAuth connection and the API key's read permissions, then try again.</p>
    <button type="button" onClick={() => retry()}>Try again</button>
  </section></main>;
}
