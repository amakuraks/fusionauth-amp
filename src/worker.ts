import { loadEnvConfig } from "@next/env";
import { getPool, transaction } from "./lib/database";
import { getConfig } from "./lib/config";
import { getUser, listAllApplications } from "./lib/fusionauth";
import { writeRegistration, writeRemoteAudit } from "./lib/registration-writes";
import type { RegistrationOperation } from "./lib/registration-jobs";

loadEnvConfig(process.cwd());

type ClaimedItem = {
  id: number;
  job_id: string;
  user_id: string;
  before_roles: string[] | null;
  target_roles: string[];
  attempts: number;
  tenant_id: string;
  application_id: string;
  operator_id: string;
  operator_email: string;
  operation: RegistrationOperation;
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

async function finishItem(item: ClaimedItem, status: "succeeded" | "skipped" | "failed", result: string,
  beforeRoles: string[] | null, afterRoles: string[] | null, remoteAuditError: string | null): Promise<void> {
  await transaction(async (client) => {
    const updated = await client.query(
      `UPDATE registration_job_items SET status = $2, result = $3, remote_audit_error = $4,
         lease_until = NULL, completed_at = now() WHERE id = $1 AND status = 'running' AND attempts = $5`,
      [item.id, status, result, remoteAuditError, item.attempts],
    );
    if (!updated.rowCount) return;
    await client.query(
      `INSERT INTO audit_events (actor_id, actor_email, tenant_id, application_id, target_user_id,
         action, outcome, job_id, job_item_id, before_roles, after_roles, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [item.operator_id, item.operator_email, item.tenant_id, item.application_id, item.user_id,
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

async function processItem(item: ClaimedItem): Promise<void> {
  const before = item.before_roles;
  const target = item.target_roles;
  try {
    const config = getConfig();
    const operator = await getUser(item.operator_id, config.operatorTenantId);
    if (!operator || operator.active === false || !operator.registrations?.some((registration) => registration.applicationId === config.clientId)) {
      throw new Error("Operator is no longer registered to the management application");
    }
    const applications = await listAllApplications(item.tenant_id);
    const application = applications.find((app) => app.id === item.application_id);
    if (!application) throw new Error("Application no longer belongs to this tenant");
    if (item.operation !== "unregister" && target.some((role) => !application.roles?.some((valid) => valid.name === role))) {
      throw new Error("A requested role no longer exists");
    }
    const user = await getUser(item.user_id, item.tenant_id);
    if (!user) throw new Error("User no longer belongs to this tenant");
    const registration = user.registrations?.find((entry) => entry.applicationId === item.application_id);
    const current = registration?.roles ?? null;

    if (item.operation === "register" && registration) {
      const recovered = item.attempts > 1 && sameRoles(current ?? [], target);
      await finishItem(item, recovered ? "succeeded" : "skipped",
        recovered ? "Matching registration observed after retry" : "User was already registered when processed",
        before, current, null);
      return;
    }
    if (item.operation === "update") {
      if (!registration) throw new Error("Registration no longer exists");
      if (sameRoles(current ?? [], target)) {
        await finishItem(item, "succeeded", "Roles already match the requested state", before, target, null);
        return;
      }
      if (!before || !sameRoles(current ?? [], before)) throw new Error("Registration roles changed since confirmation");
    }
    if (item.operation === "unregister") {
      if (!registration) {
        await finishItem(item, "succeeded", "Registration is already absent", before, null, null);
        return;
      }
      if (!before || !sameRoles(current ?? [], before)) throw new Error("Registration roles changed since confirmation");
    }

    await writeRegistration({ tenantId: item.tenant_id, applicationId: item.application_id,
      userId: item.user_id, operation: item.operation, roles: target, jobId: item.job_id });
    const after = item.operation === "unregister" ? null : target;
    const auditError = await writeRemoteAudit({ tenantId: item.tenant_id, applicationId: item.application_id,
      userId: item.user_id, operation: item.operation, operatorEmail: item.operator_email,
      jobId: item.job_id, beforeRoles: before, afterRoles: after });
    await finishItem(item, "succeeded", "Applied", before, after, auditError);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 200) : "Unexpected job failure";
    await finishItem(item, "failed", message, before, null, null);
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

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  console.log("Registration worker started");
  await Promise.all([workerLoop(), workerLoop(), workerLoop()]);
  await getPool().end();
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
