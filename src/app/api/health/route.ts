import { NextResponse } from "next/server";
import { getPool } from "@/lib/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public liveness check for load balancers: reports only whether the web server can reach PostgreSQL. */
export async function GET(): Promise<NextResponse> {
  const headers = { "Cache-Control": "no-store" };
  if (!process.env.DATABASE_URL) return NextResponse.json({ status: "ok", database: "not configured" }, { headers });
  try {
    await getPool().query("SELECT 1");
    return NextResponse.json({ status: "ok", database: "ok" }, { headers });
  } catch {
    return NextResponse.json({ status: "error", database: "unreachable" }, { status: 503, headers });
  }
}
