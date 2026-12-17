import { getAccess } from "@/lib/auth";
import { getJob } from "@/lib/jobs";

export const runtime = "nodejs";

function csv(value: unknown): string {
  const raw = value == null ? "" : String(value);
  const text = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${text.replaceAll('"', '""')}"`;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const access = await getAccess();
  if (access.status !== "authorized") return new Response("Unauthorized", { status: 401 });
  if (!process.env.DATABASE_URL) return new Response("Jobs unavailable", { status: 503 });
  const found = await getJob((await params).id, access.operator.id);
  if (!found) return new Response("Not found", { status: 404 });
  const lines = [
    ["row", "user_id", "user", "status", "attempts", "result", "remote_audit_warning"].map(csv).join(","),
    ...found.items.map((item) => [item.rowNumber, item.userId, item.label, item.status, item.attempts, item.result, item.remoteAuditError].map(csv).join(",")),
  ];
  return new Response(`\uFEFF${lines.join("\r\n")}\r\n`, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${found.job.operation}-job-${found.job.id}.csv"`, "Cache-Control": "no-store" },
  });
}
