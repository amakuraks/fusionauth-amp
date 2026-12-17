import { loadEnvConfig } from "@next/env";
import { getPool, transaction } from "./lib/database";
import { getConfig } from "./lib/config";
import { getUser, getUserByEmail, listAllApplications } from "./lib/fusionauth";
import { createImportedUser, deleteUser, writeRegistration, writeRemoteAudit } from "./lib/fusionauth-writes";
import { purgeExpiredRecords, retentionDays, type ImportRow, type JobOperation } from "./lib/jobs";

loadEnvConfig(process.cwd());

type ClaimedItem = {
  id: number;
  job_id: string;
  user_id: string | null;
  input: ImportRow | null;
  before_roles: string[] | null;
  target_roles: string[];
  attempts: number;
  tenant_id: string;
  application_id: string | null;
  operator_id: string;
  operator_email: string;
  operation: JobOperation;
};

type Outcome = {
  status: "succeeded" | "skipped" | "failed";
  result: string;
  before: string[] | null;
  after: string[] | null;
  userId?: string;
  remoteAudit?: boolean;
};

let stopping = false;
process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const sameRoles = (left: string[], right: string[]) => left.length === right.length && left.every((role) => right.includes(role));

async function claimItem(): Promise<ClaimedItem | null> {
  return transaction(async (client) => {
    const result = await client.query(`
      WITH candidate AS (
        SELECT item.id
        FROM registration_job_items item
        JOIN registration_jobs job ON job.id = item.job_id
        WHERE job.status IN ('pending', 'running')
          AND (item.status = 'pending' OR (item.status = 'running' AND item.lease_until < now()))
        ORDER BY item.id
        FOR UPDATE OF item SKIP LOCKED
        LIMIT 1
      )
      UPDATE registration_job_items item
      SET status = 'running', attempts = attempts + 1, lease_until = now() + interval '2 minutes',
          started_at = COALESCE(started_at, now())
      WHERE item.id = (SELECT id FROM candidate)
      RETURNING item.*`);
    const item = result.rows[0];
    if (!item) return null;
    const jobResult = await client.query("SELECT * FROM registration_jobs WHERE id = $1", [item.job_id]);
    const job = jobResult.rows[0];
    await client.query("UPDATE registration_jobs SET status = 'running', started_at = COALESCE(started_at, now()) WHERE id = $1", [item.job_id]);
    return { ...item, tenant_id: job.tenant_id, application_id: job.application_id,
      operator_id: job.operator_id, operator_email: job.operator_email, operation: job.operation } as ClaimedItem;
  });
}

async function finishItem(item: ClaimedItem, outcome: Outcome, remoteAuditError: string | null): Promise<void> {
  const { status, result, before: beforeRoles, after: afterRoles } = outcome;
  const userId = outcome.userId ?? item.user_id;
  await transaction(async (client) => {
    // Serialise finishers of the same job so the status count below sees every other finished item.
    await client.query("SELECT id FROM registration_jobs WHERE id = $1 FOR UPDATE", [item.job_id]);
    const updated = await client.query(
      `UPDATE registration_job_items SET status = $2, result = $3, remote_audit_error = $4, user_id = $6,
         lease_until = NULL, completed_at = now() WHERE id = $1 AND status = 'running' AND attempts = $5`,
      [item.id, status, result, remoteAuditError, item.attempts, userId],
    );
    if (!updated.rowCount) return;
    await client.query(
      `INSERT INTO audit_events (actor_id, actor_email, tenant_id, application_id, target_user_id,
         action, outcome, job_id, job_item_id, before_roles, after_roles, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [item.operator_id, item.operator_email, item.tenant_id, item.application_id, userId,
        item.operation, status, item.job_id, item.id,
        beforeRoles ? JSON.stringify(beforeRoles) : null, afterRoles ? JSON.stringify(afterRoles) : null, result],
    );
    const counts = await client.query(`
      SELECT count(*) FILTER (WHERE status IN ('pending', 'running')) AS remaining,
             count(*) FILTER (WHERE status = 'failed') AS failed,
             count(*) FILTER (WHERE status IN ('succeeded', 'skipped')) AS other
      FROM registration_job_items WHERE job_id = $1`, [item.job_id]);
    const summary = counts.rows[0];
    const remaining = Number(summary.remaining);
    const failed = Number(summary.failed);
    const other = Number(summary.other);
    const jobStatus = remaining ? "running" : failed && other ? "partial" : failed ? "failed" : "completed";
    await client.query(
      `UPDATE registration_jobs SET status = $2, completed_at = CASE WHEN $2 = 'running' THEN NULL ELSE now() END WHERE id = $1`,
      [item.job_id, jobStatus],
    );
  });
}

async function checkApplication(item: ClaimedItem, roles: string[]): Promise<void> {
  if (!item.application_id) return;
  const applications = await listAllApplications(item.tenant_id);
  const application = applications.find((app) => app.id === item.application_id);
  if (!application) throw new Error("Application no longer belongs to this tenant");
  if (roles.some((role) => !application.roles?.some((valid) => valid.name === role))) throw new Error("A requested role no longer exists");
}

async function processRegistration(item: ClaimedItem): Promise<Outcome> {
  const before = item.before_roles;
  const target = item.target_roles;
  await checkApplication(item, item.operation === "unregister" ? [] : target);
  const user = await getUser(item.user_id!, item.tenant_id);
  if (!user) throw new Error("User no longer belongs to this tenant");
  const registration = user.registrations?.find((entry) => entry.applicationId === item.application_id);
  const current = registration?.roles ?? null;

  if (item.operation === "register" && registration) {
    const recovered = item.attempts > 1 && sameRoles(current ?? [], target);
    return { status: recovered ? "succeeded" : "skipped",
      result: recovered ? "Matching registration observed after retry" : "User was already registered when processed", before, after: current };
  }
  if (item.operation === "update") {
    if (!registration) throw new Error("Registration no longer exists");
    if (sameRoles(current ?? [], target)) return { status: "succeeded", result: "Roles already match the requested state", before, after: target };
    if (!before || !sameRoles(current ?? [], before)) throw new Error("Registration roles changed since confirmation");
  }
  if (item.operation === "unregister") {
    if (!registration) return { status: "succeeded", result: "Registration is already absent", before, after: null };
    if (!before || !sameRoles(current ?? [], before)) throw new Error("Registration roles changed since confirmation");
  }
  await writeRegistration({ tenantId: item.tenant_id, applicationId: item.application_id!,
    userId: item.user_id!, operation: item.operation as "register" | "update" | "unregister", roles: target, jobId: item.job_id });
  return { status: "succeeded", result: "Applied", before, after: item.operation === "unregister" ? null : target, remoteAudit: true };
}

async function processLifecycle(item: ClaimedItem): Promise<Outcome> {
  if (item.user_id === item.operator_id) throw new Error("You cannot target your own account");
  const hardDelete = item.operation === "delete";
  const user = await getUser(item.user_id!, item.tenant_id);
  if (!user) {
    if (hardDelete) return { status: "succeeded", result: "User is already deleted", before: null, after: null };
    throw new Error("User no longer belongs to this tenant");
  }
  if (!hardDelete && user.active === false) return { status: "succeeded", result: "User is already inactive", before: null, after: null };
  const deleted = await deleteUser({ tenantId: item.tenant_id, userId: item.user_id!, hardDelete });
  return { status: "succeeded", result: !deleted ? "User is already deleted" : hardDelete ? "Permanently deleted" : "Deactivated",
    before: null, after: null, remoteAudit: deleted };
}

async function processImport(item: ClaimedItem): Promise<Outcome> {
  const row = item.input;
  if (!row) throw new Error("Import row is missing");
  await checkApplication(item, row.roles);
  const existing = await getUserByEmail(row.email, item.tenant_id);
  if (existing) {
    // Only this job sets this marker, so a match means an earlier attempt created the user.
    return existing.data?.managementImportJobId === item.job_id
      ? { status: "succeeded", result: "Created on an earlier attempt", before: null, after: row.roles, userId: existing.id }
      : { status: "skipped", result: "A user with this email already exists", before: null, after: null };
  }
  const userId = await createImportedUser({ tenantId: item.tenant_id, applicationId: item.application_id, row, jobId: item.job_id });
  return { status: "succeeded", result: item.application_id ? "Created and registered" : "Created", before: null,
    after: item.application_id ? row.roles : null, userId, remoteAudit: true };
}

async function processItem(item: ClaimedItem): Promise<void> {
  try {
    const config = getConfig();
    const operator = await getUser(item.operator_id, config.operatorTenantId);
    if (!operator || operator.active === false || !operator.registrations?.some((registration) => registration.applicationId === config.clientId)) {
      throw new Error("Operator is no longer registered to the management application");
    }
    const outcome = item.operation === "import" ? await processImport(item)
      : item.operation === "deactivate" || item.operation === "delete" ? await processLifecycle(item)
        : await processRegistration(item);
    const auditError = outcome.remoteAudit ? await writeRemoteAudit({ tenantId: item.tenant_id, applicationId: item.application_id,
      userId: outcome.userId ?? item.user_id, operation: item.operation, operatorEmail: item.operator_email,
      jobId: item.job_id, beforeRoles: outcome.before, afterRoles: outcome.after }) : null;
    await finishItem(item, outcome, auditError);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "Unexpected job failure";
    await finishItem(item, { status: "failed", result: message, before: item.before_roles, after: null }, null);
  }
}

async function workerLoop(): Promise<void> {
  while (!stopping) {
    try {
      const item = await claimItem();
      if (item) await processItem(item);
      else await pause(1500);
    } catch (error) {
      console.error("Worker cycle failed", error);
      await pause(3000);
    }
  }
}

async function purgeLoop(): Promise<void> {
  let next = 0;
  while (!stopping) {
    if (Date.now() >= next) {
      next = Date.now() + 60 * 60 * 1000;
      try {
        const purged = await purgeExpiredRecords();
        if (purged.jobs || purged.auditEvents || purged.previews) {
          console.log(`Retention purge removed ${purged.jobs} jobs, ${purged.auditEvents} audit events, ${purged.previews} snapshots`);
        }
      } catch (error) {
        console.error("Retention purge failed", error);
      }
    }
    await pause(1500);
  }
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  getConfig();
  console.log(`Job worker started; keeping finished jobs and audit events for ${retentionDays()} days`);
  await Promise.all([workerLoop(), workerLoop(), workerLoop(), purgeLoop()]);
  await getPool().end();
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
