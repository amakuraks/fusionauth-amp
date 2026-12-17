import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import writeXlsxFile from "write-excel-file/node";
import { getPool } from "../src/lib/database";
import { confirmPreview, createImportPreview, createLifecyclePreview, getJob, getPreview, retryFailedItems } from "../src/lib/jobs";
import { buildTemplate, ImportFileError, parseImportWorkbook } from "../src/lib/user-import";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const database = new URL(databaseUrl);
if (!["localhost", "127.0.0.1"].includes(database.hostname) || !database.pathname.endsWith("_test")) {
  throw new Error("Smoke test requires a local database whose name ends in _test");
}

const operatorId = randomUUID();
const tenantId = randomUUID();
const applicationId = randomUUID();
const activeUser = randomUUID();
const doomedUser = randomUUID();
type MockUser = { id: string; tenantId: string; email: string; active: boolean; firstName?: string;
  data?: Record<string, unknown>; registrations: { applicationId: string; roles: string[] }[] };
const users = new Map<string, MockUser>([
  [operatorId, { id: operatorId, tenantId, email: "operator@example.test", active: true, registrations: [{ applicationId, roles: [] }] }],
  [activeUser, { id: activeUser, tenantId, email: "active@example.test", active: true, registrations: [] }],
  [doomedUser, { id: doomedUser, tenantId, email: "doomed@example.test", active: true, registrations: [] }],
]);
let failNextCreate = false;
let dropFromDryRun = false;
const createdPasswords: string[] = [];

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  const send = (status: number, body?: unknown) => {
    response.writeHead(status, body ? { "Content-Type": "application/json" } : undefined);
    response.end(body ? JSON.stringify(body) : undefined);
  };
  if (request.headers["x-fusionauth-tenantid"] !== tenantId) return send(403);
  if (request.headers.authorization !== "smoke-key") return send(401);
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};

  if (url.pathname === "/api/application" && request.method === "GET") {
    return send(200, { applications: [{ id: applicationId, tenantId, name: "Smoke app", roles: [{ name: "reader" }, { name: "admin" }] }] });
  }
  if (url.pathname === "/api/system/audit-log" && request.method === "POST") return send(200, {});
  if (url.pathname === "/api/user" && request.method === "GET") {
    const found = [...users.values()].find((user) => user.email.toLowerCase() === url.searchParams.get("email")?.toLowerCase());
    return found ? send(200, { user: found }) : send(404);
  }
  if (url.pathname === "/api/user/bulk" && request.method === "DELETE") {
    if (url.searchParams.get("dryRun") !== "true" || body.dryRun !== true) return send(400, { generalErrors: [{ code: "smoke", message: "Only dry runs are allowed" }] });
    const ids = (body.userIds as string[]).filter((id) => users.get(id)?.tenantId === tenantId);
    return send(200, { dryRun: true, hardDelete: body.hardDelete, total: ids.length, userIds: dropFromDryRun ? ids.slice(1) : ids });
  }
  if ((url.pathname === "/api/user/registration" || url.pathname === "/api/user") && request.method === "POST") {
    if (failNextCreate) { failNextCreate = false; return send(503); }
    const input = body.user as MockUser & { password?: string };
    if (!input?.email || !input.password) return send(400, { fieldErrors: { "user.password": [{ code: "[blank]user.password", message: "Required" }] } });
    createdPasswords.push(input.password);
    const id = randomUUID();
    users.set(id, { id, tenantId, email: input.email, firstName: input.firstName, active: true, data: input.data,
      registrations: body.registration ? [{ applicationId: body.registration.applicationId, roles: body.registration.roles ?? [] }] : [] });
    return send(200, { user: { id } });
  }
  const userMatch = url.pathname.match(/^\/api\/user\/([^/]+)$/);
  if (userMatch && request.method === "GET") {
    const user = users.get(userMatch[1]);
    return user ? send(200, { user }) : send(404);
  }
  if (userMatch && request.method === "DELETE") {
    const user = users.get(userMatch[1]);
    if (!user) return send(404);
    if (url.searchParams.get("hardDelete") === "true") users.delete(user.id);
    else user.active = false;
    return send(200);
  }
  return send(404);
});

const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const rejects = async (action: () => Promise<unknown>, message: string) => {
  try { await action(); } catch { return; }
  throw new Error(message);
};
const waitFor = async (jobId: string, status: "completed" | "failed" | "partial") => {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const found = await getJob(jobId, operatorId);
    if (found?.job.status === status) return found;
    await new Promise((done) => setTimeout(done, 150));
  }
  const found = await getJob(jobId, operatorId);
  throw new Error(`Job ${jobId} did not reach ${status}; status=${found?.job.status}; results=${found?.items.map((item) => item.result).join(" | ")}`);
};
const workbook = (rows: string[][]) => writeXlsxFile([{ sheet: "users", data: rows.map((row) => row.map((value) => ({ value }))) }]).toBuffer();
const header = ["email", "firstName", "lastName", "roles"];

async function main(): Promise<void> {
  let worker: ReturnType<typeof spawn> | undefined;
  try {
    // Workbook parsing needs no FusionAuth.
    const template = await parseImportWorkbook(await buildTemplate()).catch((error) => error);
    assert(template instanceof ImportFileError && template.message === "The spreadsheet has no user rows", "Blank template was not reported as empty");
    const parsed = await parseImportWorkbook(await workbook([header, ["a@example.test", "Ann", "", "reader, admin"], ["", "", "", ""], ["b@example.test"]]));
    assert(parsed.length === 2 && parsed[0].rowNumber === 2 && parsed[1].rowNumber === 4, "Row numbers do not match the spreadsheet");
    assert(parsed[0].roles.join("|") === "reader|admin", "Roles were not split");
    await rejects(() => parseImportWorkbook(Buffer.from("not a zip")), "A non-xlsx file was accepted");
    const passwordHeader = await parseImportWorkbook(await workbook([["email", "firstName", "lastName", "password"], ["c@example.test"]])).catch((error) => error);
    assert(passwordHeader instanceof ImportFileError && /Password/.test(passwordHeader.message), "A password column was accepted");

    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Mock server did not start");
    Object.assign(process.env, {
      APP_URL: "http://localhost:3000", FUSIONAUTH_URL: `http://127.0.0.1:${address.port}`,
      FUSIONAUTH_OPERATOR_TENANT_ID: tenantId, FUSIONAUTH_CLIENT_ID: applicationId, FUSIONAUTH_CLIENT_SECRET: "smoke-only",
      FUSIONAUTH_API_KEY: "smoke-key", SESSION_SECRET: "smoke-only-session-secret-32-characters",
    });

    // Import validation: every problem is row-numbered, and any error blocks the job.
    const invalid = await createImportPreview({ operatorId, tenantId, applicationId: null, rows: [
      { rowNumber: 2, email: "new@example.test", firstName: "", lastName: "", roles: [] },
      { rowNumber: 3, email: "NEW@example.test", firstName: "", lastName: "", roles: [] },
      { rowNumber: 4, email: "not-an-email", firstName: "", lastName: "", roles: [] },
      { rowNumber: 5, email: "roles@example.test", firstName: "", lastName: "", roles: ["reader"] },
      { rowNumber: 6, email: "active@example.test", firstName: "", lastName: "", roles: [] },
    ] });
    const reasons = invalid.items.map((item) => `${item.rowNumber}:${item.state}`).join(",");
    assert(reasons === "2:ready,3:invalid,4:invalid,5:invalid,6:skipped", `Unexpected import validation: ${reasons}`);
    await rejects(() => confirmPreview(invalid.previewId, operatorId, "operator@example.test", tenantId), "An import with invalid rows was confirmed");
    const badRole = await createImportPreview({ operatorId, tenantId, applicationId, rows: [{ rowNumber: 2, email: "x@example.test", firstName: "", lastName: "", roles: ["owner"] }] });
    assert(badRole.items[0].state === "invalid", "An unknown role was accepted");

    worker = spawn(process.execPath, [resolve("node_modules/tsx/dist/cli.mjs"), resolve("src/worker.ts")], {
      cwd: process.cwd(), env: { ...process.env, NODE_ENV: "development" }, stdio: "inherit", windowsHide: true,
    });

    // Import with registration, one transient failure, then retry without repeating the created user.
    failNextCreate = true;
    const importPreview = await createImportPreview({ operatorId, tenantId, applicationId, rows: [
      { rowNumber: 2, email: "first@example.test", firstName: "First", lastName: "", roles: ["reader"] },
      { rowNumber: 3, email: "second@example.test", firstName: "", lastName: "", roles: [] },
      { rowNumber: 4, email: "active@example.test", firstName: "", lastName: "", roles: [] },
    ] });
    const importJob = await confirmPreview(importPreview.previewId, operatorId, "operator@example.test", tenantId);
    const partial = await waitFor(importJob, "partial");
    assert(partial.items.filter((item) => item.status === "failed").length === 1, "Expected one failed import row");
    assert(partial.items.find((item) => item.rowNumber === 4)?.status === "skipped", "Existing user row was not skipped");
    await retryFailedItems(importJob, operatorId);
    const imported = await waitFor(importJob, "completed");
    const created = [...users.values()].filter((user) => user.data?.managementImportJobId === importJob);
    assert(created.length === 2, `Expected 2 created users, got ${created.length}`);
    assert(created.find((user) => user.email === "first@example.test")?.registrations[0]?.roles[0] === "reader", "Imported registration roles are missing");
    assert(imported.items.every((item) => item.rowNumber === 4 || item.userId), "Created user IDs were not recorded");
    assert(new Set(createdPasswords).size === createdPasswords.length && createdPasswords.every((password) => password.length >= 32), "Hidden passwords are weak or repeated");

    // Lifecycle validation: own account, dry-run mismatch, and already-inactive users.
    const own = await createLifecyclePreview({ operatorId, tenantId, operation: "delete", userIds: [operatorId] });
    assert((await getPreview(own, operatorId))?.items[0].state === "invalid", "The operator could target their own account");
    dropFromDryRun = true;
    await rejects(() => createLifecyclePreview({ operatorId, tenantId, operation: "deactivate", userIds: [activeUser, doomedUser] }), "A dry-run mismatch was accepted");
    dropFromDryRun = false;

    const deactivateJob = await confirmPreview(await createLifecyclePreview({ operatorId, tenantId, operation: "deactivate", userIds: [activeUser] }),
      operatorId, "operator@example.test", tenantId);
    await waitFor(deactivateJob, "completed");
    assert(users.get(activeUser)?.active === false, "Deactivate did not deactivate");
    const again = await createLifecyclePreview({ operatorId, tenantId, operation: "deactivate", userIds: [activeUser] });
    assert((await getPreview(again, operatorId))?.items[0].state === "skipped", "An inactive user was not skipped");
    await rejects(() => confirmPreview(again, operatorId, "operator@example.test", tenantId), "A job with nothing to do was confirmed");

    const deleteJob = await confirmPreview(await createLifecyclePreview({ operatorId, tenantId, operation: "delete", userIds: [doomedUser] }),
      operatorId, "operator@example.test", tenantId);
    await waitFor(deleteJob, "completed");
    assert(!users.has(doomedUser), "Permanent delete did not delete");

    const audits = await getPool().query("SELECT count(*)::integer AS count FROM audit_events WHERE actor_id = $1", [operatorId]);
    assert(audits.rows[0].count === 5, `Expected 5 audit events, got ${audits.rows[0].count}`);
    console.log("Stage 4 smoke test passed: workbook parsing, import validation, import with retry, own-account guard, dry run, deactivate, permanent delete, audit");
  } finally {
    worker?.kill();
    await new Promise<void>((done) => server.close(() => done()));
    await getPool().query("DELETE FROM audit_events WHERE actor_id = $1", [operatorId]);
    await getPool().query("DELETE FROM registration_job_items WHERE job_id IN (SELECT id FROM registration_jobs WHERE operator_id = $1)", [operatorId]);
    await getPool().query("DELETE FROM registration_jobs WHERE operator_id = $1", [operatorId]);
    await getPool().query("DELETE FROM registration_previews WHERE operator_id = $1", [operatorId]);
    await getPool().end();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
