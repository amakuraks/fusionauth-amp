import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { getPool } from "../src/lib/database";
import { confirmPreview, createPreview, getJob, getPreview, retryFailedItems } from "../src/lib/registration-jobs";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const database = new URL(databaseUrl);
if (!["localhost", "127.0.0.1"].includes(database.hostname) || !database.pathname.endsWith("_test")) {
  throw new Error("Smoke test requires a local database whose name ends in _test");
}

const operatorId = randomUUID();
const tenantId = randomUUID();
const applicationId = randomUUID();
const userOne = randomUUID();
const userTwo = randomUUID();
const foreignUser = randomUUID();
type MockUser = { id: string; tenantId: string; email: string; registrations: { applicationId: string; roles: string[]; data?: { retained: boolean } }[] };
const users = new Map<string, MockUser>([
  [operatorId, { id: operatorId, tenantId, email: "operator@example.test", registrations: [{ applicationId, roles: [] }] }],
  [userOne, { id: userOne, tenantId, email: "one@example.test", registrations: [] }],
  [userTwo, { id: userTwo, tenantId, email: "two@example.test", registrations: [] }],
  [foreignUser, { id: foreignUser, tenantId: randomUUID(), email: "other@example.test", registrations: [] }],
]);
let failNextRegister = false;
const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  const send = (status: number, body?: unknown) => {
    response.writeHead(status, body ? { "Content-Type": "application/json" } : undefined);
    response.end(body ? JSON.stringify(body) : undefined);
  };
  if (request.headers["x-fusionauth-tenantid"] !== tenantId) return send(403);
  if (request.headers.authorization !== "smoke-key") return send(401);
  if (url.pathname === "/api/application" && request.method === "GET") {
    return send(200, { applications: [{ id: applicationId, tenantId, name: "Smoke app", roles: [{ name: "reader" }, { name: "admin" }] }] });
  }
  if (url.pathname === "/api/system/audit-log" && request.method === "POST") return send(200, {});
  const userMatch = url.pathname.match(/^\/api\/user\/([^/]+)$/);
  if (userMatch && request.method === "GET") {
    const user = users.get(userMatch[1]);
    return user ? send(200, { user }) : send(404);
  }
  const registrationMatch = url.pathname.match(/^\/api\/user\/registration\/([^/]+)(?:\/([^/]+))?$/);
  if (!registrationMatch) return send(404);
  const user = users.get(registrationMatch[1]);
  if (!user || user.tenantId !== tenantId) return send(404);
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) as { registration?: { applicationId?: string; roles?: string[] } } : {};
  if (request.method === "POST" && !registrationMatch[2]) {
    if (failNextRegister) { failNextRegister = false; return send(503); }
    if (body.registration?.applicationId !== applicationId) return send(400);
    user.registrations.push({ applicationId, roles: body.registration.roles ?? [], data: { retained: true } });
    return send(200, {});
  }
  if (registrationMatch[2] !== applicationId) return send(404);
  const current = user.registrations.find((item) => item.applicationId === applicationId);
  if (!current) return send(404);
  if (request.method === "PATCH") {
    if (request.headers["content-type"] !== "application/merge-patch+json") return send(415);
    current.roles = body.registration?.roles ?? [];
    return send(200, {});
  }
  if (request.method === "DELETE") {
    user.registrations.splice(user.registrations.indexOf(current), 1);
    return send(200);
  }
  return send(405);
});

const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const waitFor = async (jobId: string, status: "completed" | "failed") => {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const found = await getJob(jobId, operatorId);
    if (found?.job.status === status) return found;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const found = await getJob(jobId, operatorId);
  throw new Error(`Job ${jobId} did not reach ${status}; status=${found?.job.status}; result=${found?.items[0]?.result}`);
};

async function main(): Promise<void> {
let worker: ReturnType<typeof spawn> | undefined;
try {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock server did not start");
  Object.assign(process.env, {
    APP_URL: "http://localhost:3000", FUSIONAUTH_URL: `http://127.0.0.1:${address.port}`,
    FUSIONAUTH_OPERATOR_TENANT_ID: tenantId, FUSIONAUTH_CLIENT_ID: applicationId,
    FUSIONAUTH_CLIENT_SECRET: "smoke-only",
    FUSIONAUTH_API_KEY: "smoke-key", SESSION_SECRET: "smoke-only-session-secret-32-characters",
  });

  const invalidId = await createPreview({ operatorId, tenantId, applicationId, operation: "register", roles: ["reader"], userIds: [foreignUser] });
  const invalid = await getPreview(invalidId, operatorId);
  assert(invalid?.items[0].state === "invalid", "Cross-tenant user was accepted");
  let invalidBlocked = false;
  try { await confirmPreview(invalidId, operatorId, "operator@example.test"); }
  catch { invalidBlocked = true; }
  assert(invalidBlocked, "Invalid preview was confirmed");

  const makeJob = async (operation: "register" | "update" | "unregister", userId: string, roles: string[]) => {
    const previewId = await createPreview({ operatorId, tenantId, applicationId, operation, roles, userIds: [userId] });
    return confirmPreview(previewId, operatorId, "operator@example.test");
  };

  worker = spawn(process.execPath, [resolve("node_modules/tsx/dist/cli.mjs"), resolve("src/worker.ts")], {
    cwd: process.cwd(), env: { ...process.env, NODE_ENV: "development" }, stdio: "inherit", windowsHide: true,
  });
  const registerJob = await makeJob("register", userOne, ["reader"]);
  assert((await waitFor(registerJob, "completed")).items[0].status === "succeeded", "Register failed");
  assert(users.get(userOne)?.registrations[0].roles[0] === "reader", "Register did not set roles");

  const updateJob = await makeJob("update", userOne, ["admin"]);
  assert((await waitFor(updateJob, "completed")).items[0].status === "succeeded", "Update failed");
  assert(users.get(userOne)?.registrations[0].data?.retained, "Update removed unrelated registration data");

  failNextRegister = true;
  const failedJob = await makeJob("register", userTwo, ["reader"]);
  assert((await waitFor(failedJob, "failed")).items[0].attempts === 1, "Expected first attempt to fail");
  await retryFailedItems(failedJob, operatorId);
  assert((await waitFor(failedJob, "completed")).items[0].attempts === 2, "Retry did not complete");

  const unregisterJob = await makeJob("unregister", userOne, []);
  assert((await waitFor(unregisterJob, "completed")).items[0].status === "succeeded", "Unregister failed");
  assert(users.get(userOne)?.registrations.length === 0, "Unregister did not remove registration");

  users.get(operatorId)!.registrations = [];
  const revokedJob = await makeJob("update", userTwo, ["admin"]);
  assert((await waitFor(revokedJob, "failed")).items[0].result === "Operator is no longer registered to the management application", "Revoked operator was allowed to write");
  assert(users.get(userTwo)?.registrations[0].roles[0] === "reader", "Revoked operator changed a registration");

  const audits = await getPool().query("SELECT count(*)::integer AS count FROM audit_events WHERE actor_id = $1", [operatorId]);
  assert(audits.rows[0].count === 6, "Expected an audit event for each processed attempt");
  console.log("Stage 3 smoke test passed: tenant validation, registration-only operator, writes, retry, revocation, audit");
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
