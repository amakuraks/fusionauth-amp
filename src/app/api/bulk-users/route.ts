import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/auth";
import { bulkUserRow, type BulkUserPage, type BulkUserRow } from "@/lib/bulk-users";
import { listAllApplications, listTenants, searchUsers } from "@/lib/fusionauth";

export const runtime = "nodejs";

type RegistrationStatus = "all" | "registered" | "unregistered";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const access = await getAccess();
  if (access.status !== "authorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = request.nextUrl.searchParams;
  const tenantId = params.get("tenant") ?? "";
  const applicationId = params.get("application") ?? "";
  const status = params.get("status") ?? "all";
  const role = params.get("role")?.trim() || undefined;
  const identity = params.get("q")?.trim().slice(0, 100) || undefined;
  const cursor = params.get("cursor") || undefined;
  // Without an application the table lists every tenant user, so only "all" applies and there are no roles.
  if (!uuid.test(tenantId) || (applicationId && !uuid.test(applicationId)) || !["all", "registered", "unregistered"].includes(status) ||
    (!applicationId && (status !== "all" || role)) || (cursor && cursor.length > 4096) || (status === "unregistered" && role)) {
    return NextResponse.json({ error: "Invalid filter" }, { status: 400 });
  }
  try {
    const tenants = await listTenants();
    if (!tenants.some((tenant) => tenant.id === tenantId)) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
    const application = applicationId ? (await listAllApplications(tenantId)).find((item) => item.id === applicationId) : undefined;
    if (applicationId && !application) return NextResponse.json({ error: "Application not found" }, { status: 404 });
    if (role && !application?.roles?.some((item) => item.name === role)) {
      return NextResponse.json({ error: "Role not found" }, { status: 400 });
    }
    const filters = { tenantId, applicationId: applicationId || undefined, registrationStatus: status as RegistrationStatus, role, identity };
    if (params.get("selection") === "all") {
      const rows = new Map<string, BulkUserRow>();
      let nextResults: string | undefined;
      for (let pageNumber = 0; pageNumber < 6; pageNumber++) {
        const page = await searchUsers({ ...filters, cursor: nextResults });
        page.users.forEach((user) => {
          const row = bulkUserRow(user, applicationId);
          rows.set(row.id, row);
        });
        if (rows.size > 100) return NextResponse.json({ error: "More than 100 users match. Narrow the filters first." }, { status: 413 });
        if (!page.nextResults) return NextResponse.json({ rows: [...rows.values()] }, { headers: { "Cache-Control": "no-store" } });
        nextResults = page.nextResults;
      }
      return NextResponse.json({ error: "Could not select the complete result. Narrow the filters first." }, { status: 413 });
    }
    const page = await searchUsers({ ...filters, cursor });
    const result: BulkUserPage = { rows: page.users.map((user) => bulkUserRow(user, applicationId)),
      total: page.total, nextResults: page.users.length === 25 ? page.nextResults : undefined };
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Bulk user search failed", error);
    // FusionAuth error codes and messages are safe to show operators; other errors stay generic.
    const message = error instanceof Error && error.message.startsWith("FusionAuth") ? error.message : "Could not load tenant users";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
