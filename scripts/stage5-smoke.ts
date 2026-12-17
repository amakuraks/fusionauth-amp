import { randomUUID } from "node:crypto";
import { getPool } from "../src/lib/database";
import { purgeExpiredRecords, retentionDays } from "../src/lib/jobs";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const database = new URL(databaseUrl);
if (!["localhost", "127.0.0.1"].includes(database.hostname) || !database.pathname.endsWith("_test")) {
  throw new Error("Smoke test requires a local database whose name ends in _test");
}

const operatorId = randomUUID();
const tenantId = randomUUID();
const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };

/** Inserts a finished one-item job with an audit event, completed `ageDays` ago. */
async function seedJob(status: string, ageDays: number): Promise<string> {
  const pool = getPool();
  const previewId = randomUUID();
  const jobId = randomUUID();
  const age = `${ageDays} days`;
  await pool.query(`INSERT INTO registration_previews (id, operator_id, tenant_id, application_id, operation, items, status, created_at, expires_at)
    VALUES ($1, $2, $3, NULL, 'deactivate', '[]', 'confirmed', now() - $4::interval, now() - $4::interval)`, [previewId, operatorId, tenantId, age]);
  await pool.query(`INSERT INTO registration_jobs (id, preview_id, operator_id, operator_email, tenant_id, application_id, operation, status, created_at, completed_at)
    VALUES ($1, $2, $3, 'operator@example.test', $4, NULL, 'deactivate', $5, now() - $6::interval, CASE WHEN $5 IN ('pending', 'running') THEN NULL ELSE now() - $6::interval END)`,
  [jobId, previewId, operatorId, tenantId, status, age]);
  const item = await pool.query(`INSERT INTO registration_job_items (job_id, user_id, user_label, status) VALUES ($1, $2, 'user', 'succeeded') RETURNING id`, [jobId, randomUUID()]);
  await pool.query(`INSERT INTO audit_events (actor_id, actor_email, tenant_id, target_user_id, action, outcome, job_id, job_item_id, created_at)
    VALUES ($1, 'operator@example.test', $2, NULL, 'deactivate', 'succeeded', $3, $4, now() - $5::interval)`, [operatorId, tenantId, jobId, item.rows[0].id, age]);
  return jobId;
}

async function main(): Promise<void> {
  const pool = getPool();
  try {
    assert(retentionDays() >= 1, "Default retention is invalid");
    const old = await seedJob("completed", 40);
    const oldPartial = await seedJob("partial", 40);
    const recent = await seedJob("completed", 5);
    const stuck = await seedJob("running", 40);
    const expiredSnapshot = randomUUID();
    await pool.query(`INSERT INTO registration_previews (id, operator_id, tenant_id, operation, items, expires_at)
      VALUES ($1, $2, $3, 'deactivate', '[]', now() - interval '2 days')`, [expiredSnapshot, operatorId, tenantId]);

    await purgeExpiredRecords(30);

    const remaining = await pool.query("SELECT id FROM registration_jobs WHERE operator_id = $1", [operatorId]);
    const ids = remaining.rows.map((row) => row.id).sort();
    assert(!ids.includes(old) && !ids.includes(oldPartial), "Old finished jobs were not purged");
    assert(ids.includes(recent), "A job inside the retention window was purged");
    assert(ids.includes(stuck), "An unfinished job was purged");
    const items = await pool.query("SELECT count(*)::integer AS count FROM registration_job_items WHERE job_id = ANY($1::uuid[])", [[old, oldPartial]]);
    assert(items.rows[0].count === 0, "Items of purged jobs remain");
    const audits = await pool.query("SELECT job_id FROM audit_events WHERE actor_id = $1", [operatorId]);
    assert(audits.rows.length === 1 && audits.rows[0].job_id === recent, "Audit events were not purged to the retention window");
    const previews = await pool.query("SELECT count(*)::integer AS count FROM registration_previews WHERE operator_id = $1", [operatorId]);
    assert(previews.rows[0].count === 2, `Expected 2 snapshots to remain, got ${previews.rows[0].count}`);
    console.log("Stage 5 smoke test passed: retention purge of jobs, items, audit events, and expired snapshots");
  } finally {
    await pool.query("DELETE FROM audit_events WHERE actor_id = $1", [operatorId]);
    await pool.query("DELETE FROM registration_job_items WHERE job_id IN (SELECT id FROM registration_jobs WHERE operator_id = $1)", [operatorId]);
    await pool.query("DELETE FROM registration_jobs WHERE operator_id = $1", [operatorId]);
    await pool.query("DELETE FROM registration_previews WHERE operator_id = $1", [operatorId]);
    await pool.end();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
