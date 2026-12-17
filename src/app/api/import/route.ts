import { NextResponse } from "next/server";
import { getAccess } from "@/lib/auth";
import { listAllApplications, listTenants } from "@/lib/fusionauth";
import { createImportPreview } from "@/lib/jobs";
import { ImportFileError, maxImportBytes, parseImportWorkbook } from "@/lib/user-import";

export const runtime = "nodejs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/** Validates an uploaded import workbook and stores an internal validation snapshot. Nothing is written to FusionAuth. */
export async function POST(request: Request): Promise<NextResponse> {
  const access = await getAccess();
  if (access.status !== "authorized") return fail("Unauthorized", 401);
  if (!process.env.DATABASE_URL) return fail("Imports need job storage", 503);
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxImportBytes + 64 * 1024) return fail("The file is larger than 1 MB", 413);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("Upload a spreadsheet file");
  }
  const tenantId = String(form.get("tenantId") ?? "");
  const applicationId = String(form.get("applicationId") ?? "") || null;
  const file = form.get("file");
  if (!uuid.test(tenantId) || (applicationId && !uuid.test(applicationId))) return fail("Invalid tenant or application");
  if (!(file instanceof File) || !file.size) return fail("Choose an .xlsx file to upload");
  if (!file.name.toLowerCase().endsWith(".xlsx")) return fail("Only .xlsx files are accepted");
  if (file.size > maxImportBytes) return fail("The file is larger than 1 MB", 413);

  try {
    if (!(await listTenants()).some((tenant) => tenant.id === tenantId)) return fail("Tenant not found", 404);
    if (applicationId && !(await listAllApplications(tenantId)).some((app) => app.id === applicationId)) return fail("Application not found", 404);
    const rows = await parseImportWorkbook(Buffer.from(await file.arrayBuffer()));
    const { previewId, items } = await createImportPreview({ operatorId: access.operator.id, tenantId, applicationId, rows });
    return NextResponse.json({
      previewId,
      rows: items.map((item) => ({ rowNumber: item.rowNumber, email: item.input?.email ?? "", roles: item.targetRoles, state: item.state, reason: item.reason })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ImportFileError) return fail(error.message);
    console.error("Import validation failed", error);
    const message = error instanceof Error && (error.message.startsWith("FusionAuth") || error.message.startsWith("The spreadsheet")
      || error.message === "Application does not belong to this tenant") ? error.message : "Could not validate the spreadsheet";
    return fail(message, 502);
  }
}
