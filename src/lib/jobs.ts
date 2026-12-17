import { randomUUID } from "node:crypto";
import { getPool, transaction } from "./database";
import { bulkDeleteDryRun, getUser, getUserByEmail, listAllApplications } from "./fusionauth";
import { userLabel } from "./view";

export type RegistrationOperation = "register" | "update" | "unregister";
export type LifecycleOperation = "deactivate" | "delete";
export type JobOperation = RegistrationOperation | LifecycleOperation | "import";
export type ImportRow = { email: string; firstName: string; lastName: string; roles: string[] };
export type PreviewItem = {
  userId: string | null;
  label: string;
  state: "ready" | "skipped" | "invalid";
  reason?: string;
  beforeRoles: string[] | null;
  targetRoles: string[];
  rowNumber?: number;
  input?: ImportRow;
};
export type Preview = {
  id: string;
  operatorId: string;
  tenantId: string;
  applicationId: string | null;
  operation: JobOperation;
  roles: string[];
  items: PreviewItem[];
  status: "open" | "confirmed";
  expiresAt: Date;
};
export type Job = {
  id: string;
  operatorId: string;
  operatorEmail: string;
  tenantId: string;
  applicationId: string | null;
  operation: JobOperation;
  roles: string[];
  status: "pending" | "running" | "completed" | "partial" | "failed";
  createdAt: Date;
};
export type JobItem = {
  id: number;
  userId: string | null;
  label: string;
  rowNumber: number | null;
  beforeRoles: string[] | null;
  targetRoles: string[];
  status: "pending" | "running" | "succeeded" | "skipped" | "failed";
  attempts: number;
  result?: string;
  remoteAuditError?: string;
};

export const operationLabels: Record<JobOperation, string> = {
  register: "Register",
  update: "Update roles",
  unregister: "Delete registration",
  deactivate: "Deactivate users",
  delete: "Permanently delete users",
  import: "Import users",
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const maxImportRows = 500;

export function parseTargetIds(input: string): string[] {
  const ids = [...new Set(input.split(/[\s,;]+/).map((id) => id.trim()).filter(Boolean))];
  if (!ids.length || ids.length > 100) throw new Error("Select 1 to 100 users");
  if (ids.some((id) => !uuid.test(id))) throw new Error("Selected users contain an invalid ID");
  return ids;
}

function sameRoles(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((role) => right.includes(role));
}

/** Runs lookups five at a time to stay gentle on FusionAuth. */
async function inBatches<T, R>(values: T[], lookup: (value: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let index = 0; index < values.length; index += 5) {
    results.push(...await Promise.all(values.slice(index, index + 5).map(lookup)));
  }
  return results;
}

async function savePreview(input: {
  operatorId: string;
  tenantId: string;
  applicationId: string | null;
  operation: JobOperation;
  roles: string[];
  items: PreviewItem[];
}): Promise<string> {
  const id = randomUUID();
  await getPool().query(
    `INSERT INTO registration_previews (id, operator_id, tenant_id, application_id, operation, roles, items, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() + interval '15 minutes')`,
    [id, input.operatorId, input.tenantId, input.applicationId, input.operation, JSON.stringify(input.roles), JSON.stringify(input.items)],
  );
  return id;
}

export async function createPreview(input: {
  operatorId: string;
  tenantId: string;
  applicationId: string;
  operation: RegistrationOperation;
  roles: string[];
  userIds: string[];
}): Promise<string> {
  const applications = await listAllApplications(input.tenantId);
  const application = applications.find((app) => app.id === input.applicationId);
  if (!application) throw new Error("Application does not belong to this tenant");
  const roles = [...new Set(input.roles.map((role) => role.trim()).filter(Boolean))];
  if (input.operation !== "unregister" && roles.some((role) => !application.roles?.some((valid) => valid.name === role))) {
    throw new Error("One or more roles do not belong to this application");
  }
  if (input.operation === "unregister" && roles.length) throw new Error("Unregister does not accept roles");

  const users = await inBatches(input.userIds, (id) => getUser(id, input.tenantId));
  const items = input.userIds.map((userId, position): PreviewItem => {
    const user = users[position];
    if (!user) return { userId, label: userId, state: "invalid", reason: "User not found in this tenant", beforeRoles: null, targetRoles: roles };
    const registration = user.registrations?.find((entry) => entry.applicationId === input.applicationId);
    const beforeRoles = registration?.roles ?? null;
    let state: PreviewItem["state"] = "ready";
    let reason: string | undefined;
    if (input.operation === "register" && registration) {
      state = "skipped";
      reason = "Already registered";
    } else if (input.operation !== "register" && !registration) {
      state = "invalid";
      reason = "Registration not found";
    } else if (input.operation === "update" && beforeRoles && sameRoles(beforeRoles, roles)) {
      state = "skipped";
      reason = "Roles already match";
    }
    return { userId, label: userLabel(user), state, reason, beforeRoles, targetRoles: roles };
  });
  return savePreview({ ...input, roles, items });
}

/** Validates a deactivate or permanent delete against current FusionAuth state and its dry-run result. */
export async function createLifecyclePreview(input: {
  operatorId: string;
  tenantId: string;
  operation: LifecycleOperation;
  userIds: string[];
}): Promise<string> {
  const users = await inBatches(input.userIds, (id) => getUser(id, input.tenantId));
  const items = input.userIds.map((userId, position): PreviewItem => {
    const user = users[position];
    const base = { userId, beforeRoles: null, targetRoles: [] };
    if (!user) return { ...base, label: userId, state: "invalid", reason: "User not found in this tenant" };
    if (userId === input.operatorId) return { ...base, label: userLabel(user), state: "invalid", reason: "You cannot target your own account" };
    if (input.operation === "deactivate" && user.active === false) return { ...base, label: userLabel(user), state: "skipped", reason: "Already inactive" };
    return { ...base, label: userLabel(user), state: "ready" };
  });
  const ready = items.filter((item) => item.state === "ready").map((item) => item.userId!);
  if (ready.length && !items.some((item) => item.state === "invalid")) {
    const affected = new Set(await bulkDeleteDryRun({ tenantId: input.tenantId, userIds: ready, hardDelete: input.operation === "delete" }));
    if (affected.size !== ready.length || ready.some((id) => !affected.has(id))) {
      throw new Error("FusionAuth's dry run did not match the selected users. Refresh and try again.");
    }
  }
  return savePreview({ ...input, applicationId: null, roles: [], items });
}

/** Validates parsed spreadsheet rows. Invalid rows block the import; existing users are skipped. */
export async function createImportPreview(input: {
  operatorId: string;
  tenantId: string;
  applicationId: string | null;
  rows: (ImportRow & { rowNumber: number })[];
}): Promise<{ previewId: string; items: PreviewItem[] }> {
  if (!input.rows.length) throw new Error("The spreadsheet has no user rows");
  if (input.rows.length > maxImportRows) throw new Error(`The spreadsheet has more than ${maxImportRows} user rows`);
  const application = input.applicationId
    ? (await listAllApplications(input.tenantId)).find((app) => app.id === input.applicationId)
    : null;
  if (input.applicationId && !application) throw new Error("Application does not belong to this tenant");

  const firstRowByEmail = new Map<string, number>();
  const items = input.rows.map((row): PreviewItem => {
    const normalized = { ...row, email: row.email.trim(), roles: [...new Set(row.roles)] };
    const item = (state: PreviewItem["state"], reason?: string): PreviewItem => ({
      userId: null, label: normalized.email || `Row ${row.rowNumber}`, state, reason, beforeRoles: null,
      targetRoles: normalized.roles, rowNumber: row.rowNumber,
      input: { email: normalized.email, firstName: normalized.firstName, lastName: normalized.lastName, roles: normalized.roles },
    });
    if (!normalized.email) return item("invalid", "Email is required");
    if (normalized.email.length > 254 || !email.test(normalized.email)) return item("invalid", "Email format is invalid");
    const key = normalized.email.toLowerCase();
    const first = firstRowByEmail.get(key);
    if (first) return item("invalid", `Duplicate email; first used on row ${first}`);
    firstRowByEmail.set(key, row.rowNumber);
    if (normalized.firstName.length > 100 || normalized.lastName.length > 100) return item("invalid", "Names must be 100 characters or fewer");
    if (normalized.roles.length && !application) return item("invalid", "Choose an application to assign roles");
    const unknown = normalized.roles.find((role) => !application?.roles?.some((valid) => valid.name === role));
    if (unknown) return item("invalid", `Role "${unknown.slice(0, 60)}" does not belong to the application`);
    return item("ready");
  });

  const candidates = items.filter((item) => item.state === "ready");
  const existing = await inBatches(candidates, (item) => getUserByEmail(item.input!.email, input.tenantId));
  candidates.forEach((item, position) => {
    if (existing[position]) {
      item.state = "skipped";
      item.reason = "A user with this email already exists";
    }
  });
  const roles = [...new Set(items.flatMap((item) => item.targetRoles))];
  const previewId = await savePreview({ operatorId: input.operatorId, tenantId: input.tenantId,
    applicationId: input.applicationId, operation: "import", roles, items });
  return { previewId, items };
}

export async function getPreview(id: string, operatorId: string): Promise<Preview | null> {
  if (!uuid.test(id)) return null;
  const result = await getPool().query(
    `SELECT * FROM registration_previews WHERE id = $1 AND operator_id = $2`,
    [id, operatorId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id, operatorId: row.operator_id, tenantId: row.tenant_id,
    applicationId: row.application_id, operation: row.operation, roles: row.roles,
    items: row.items, status: row.status, expiresAt: row.expires_at,
  };
}

export async function confirmPreview(previewId: string, operatorId: string, operatorEmail: string, tenantId?: string): Promise<string> {
  return transaction(async (client) => {
    const result = await client.query("SELECT * FROM registration_previews WHERE id = $1 AND operator_id = $2 FOR UPDATE", [previewId, operatorId]);
    const preview = result.rows[0];
    if (!preview || preview.status !== "open" || new Date(preview.expires_at).getTime() <= Date.now()
      || (tenantId && preview.tenant_id !== tenantId)) {
      throw new Error("Preview is missing, expired, or already confirmed");
    }
    const items = preview.items as PreviewItem[];
    if (items.some((item) => item.state === "invalid")) {
      throw new Error(preview.operation === "import"
        ? "Fix the invalid rows and upload the spreadsheet again."
        : "Selected users changed. Refresh and try again.");
    }
    const ready = items.filter((item) => item.state === "ready");
    if (!ready.length) throw new Error("No changes are ready to execute");
    const id = randomUUID();
    await client.query(
      `INSERT INTO registration_jobs (id, preview_id, operator_id, operator_email, tenant_id, application_id, operation, roles)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, previewId, operatorId, operatorEmail, preview.tenant_id, preview.application_id, preview.operation, JSON.stringify(preview.roles)],
    );
    for (const item of items) {
      await client.query(
        `INSERT INTO registration_job_items (job_id, user_id, user_label, before_roles, target_roles, status, result, completed_at, row_number, input)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $6 = 'skipped' THEN now() ELSE NULL END, $8, $9)`,
        [id, item.userId, item.label, item.beforeRoles ? JSON.stringify(item.beforeRoles) : null,
          JSON.stringify(item.targetRoles), item.state === "skipped" ? "skipped" : "pending", item.reason ?? null,
          item.rowNumber ?? null, item.input ? JSON.stringify(item.input) : null],
      );
    }
    await client.query("UPDATE registration_previews SET status = 'confirmed' WHERE id = $1", [previewId]);
    return id;
  });
}

export async function retryFailedItems(jobId: string, operatorId: string): Promise<number> {
  return transaction(async (client) => {
    const result = await client.query("SELECT * FROM registration_jobs WHERE id = $1 AND operator_id = $2 FOR UPDATE", [jobId, operatorId]);
    const job = result.rows[0];
    if (!job || !["partial", "failed"].includes(job.status)) throw new Error("Job is not ready for retry");
    const reset = await client.query(
      `UPDATE registration_job_items SET status = 'pending', result = NULL, remote_audit_error = NULL,
         lease_until = NULL, completed_at = NULL WHERE job_id = $1 AND status = 'failed'`,
      [jobId],
    );
    if (!reset.rowCount) throw new Error("No failed items to retry");
    await client.query("UPDATE registration_jobs SET status = 'pending', completed_at = NULL WHERE id = $1", [jobId]);
    return reset.rowCount;
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- pg rows are untyped
function toJob(row: Record<string, any>): Job {
  return {
    id: row.id, operatorId: row.operator_id, operatorEmail: row.operator_email,
    tenantId: row.tenant_id, applicationId: row.application_id, operation: row.operation,
    roles: row.roles, status: row.status, createdAt: row.created_at,
  };
}

export async function getJob(id: string, operatorId: string): Promise<{ job: Job; items: JobItem[] } | null> {
  if (!uuid.test(id)) return null;
  const result = await getPool().query("SELECT * FROM registration_jobs WHERE id = $1 AND operator_id = $2", [id, operatorId]);
  const row = result.rows[0];
  if (!row) return null;
  const itemRows = await getPool().query("SELECT * FROM registration_job_items WHERE job_id = $1 ORDER BY row_number NULLS LAST, id", [id]);
  return {
    job: toJob(row),
    items: itemRows.rows.map((item) => ({
      id: Number(item.id), userId: item.user_id, label: item.user_label, rowNumber: item.row_number,
      beforeRoles: item.before_roles, targetRoles: item.target_roles,
      status: item.status, attempts: item.attempts,
      result: item.result ?? undefined, remoteAuditError: item.remote_audit_error ?? undefined,
    })),
  };
}

export async function listJobs(operatorId: string, tenantId: string): Promise<Job[]> {
  const result = await getPool().query(
    "SELECT * FROM registration_jobs WHERE operator_id = $1 AND tenant_id = $2 ORDER BY created_at DESC LIMIT 50",
    [operatorId, tenantId],
  );
  return result.rows.map(toJob);
}

export async function listUserAudit(tenantId: string, userId: string): Promise<{
  id: number;
  actorEmail: string;
  applicationId: string | null;
  action: string;
  outcome: string;
  jobId: string | null;
  beforeRoles: string[] | null;
  afterRoles: string[] | null;
  detail: string | null;
  createdAt: Date;
}[]> {
  const result = await getPool().query(
    "SELECT * FROM audit_events WHERE tenant_id = $1 AND target_user_id = $2 ORDER BY created_at DESC LIMIT 100",
    [tenantId, userId],
  );
  return result.rows.map((row) => ({
    id: Number(row.id), actorEmail: row.actor_email, applicationId: row.application_id,
    action: row.action, outcome: row.outcome, jobId: row.job_id,
    beforeRoles: row.before_roles, afterRoles: row.after_roles, detail: row.detail,
    createdAt: row.created_at,
  }));
}

/** Days to keep finished jobs, their items and audit events. Set with RETENTION_DAYS (default 365). */
export function retentionDays(): number {
  const value = process.env.RETENTION_DAYS?.trim() || "365";
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1) throw new Error("RETENTION_DAYS must be a whole number of days, at least 1");
  return days;
}

/** Deletes finished jobs and audit events older than the retention window, and unconfirmed snapshots a day after they expire. */
export async function purgeExpiredRecords(days = retentionDays()): Promise<{ jobs: number; auditEvents: number; previews: number }> {
  return transaction(async (client) => {
    const cutoff = [`${days} days`];
    const oldJobs = `SELECT id FROM registration_jobs WHERE status IN ('completed', 'partial', 'failed') AND completed_at < now() - $1::interval`;
    const audit = await client.query(`DELETE FROM audit_events WHERE created_at < now() - $1::interval OR job_id IN (${oldJobs})`, cutoff);
    await client.query(`DELETE FROM registration_job_items WHERE job_id IN (${oldJobs})`, cutoff);
    const jobs = await client.query(`DELETE FROM registration_jobs WHERE id IN (${oldJobs}) RETURNING preview_id`, cutoff);
    const previews = await client.query(
      `DELETE FROM registration_previews WHERE id = ANY($1::uuid[]) OR (status = 'open' AND expires_at < now() - interval '1 day')`,
      [jobs.rows.map((row) => row.preview_id)],
    );
    return { jobs: jobs.rowCount ?? 0, auditEvents: audit.rowCount ?? 0, previews: previews.rowCount ?? 0 };
  });
}
