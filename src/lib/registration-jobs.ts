import { randomUUID } from "node:crypto";
import { getPool, transaction } from "./database";
import { getUser, listAllApplications } from "./fusionauth";
import { userLabel } from "./view";

export type RegistrationOperation = "register" | "update" | "unregister";
export type PreviewItem = {
  userId: string;
  label: string;
  state: "ready" | "skipped" | "invalid";
  reason?: string;
  beforeRoles: string[] | null;
  targetRoles: string[];
};
export type Preview = {
  id: string;
  operatorId: string;
  tenantId: string;
  applicationId: string;
  operation: RegistrationOperation;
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
  applicationId: string;
  operation: RegistrationOperation;
  roles: string[];
  status: "pending" | "running" | "completed" | "partial" | "failed";
  createdAt: Date;
};
export type JobItem = {
  id: number;
  userId: string;
  label: string;
  beforeRoles: string[] | null;
  targetRoles: string[];
  status: "pending" | "running" | "succeeded" | "skipped" | "failed";
  attempts: number;
  result?: string;
  remoteAuditError?: string;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseTargetIds(input: string): string[] {
  const ids = [...new Set(input.split(/[\s,;]+/).map((id) => id.trim()).filter(Boolean))];
  if (!ids.length || ids.length > 100) throw new Error("Select 1 to 100 users");
  if (ids.some((id) => !uuid.test(id))) throw new Error("Selected users contain an invalid ID");
  return ids;
}

function sameRoles(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((role) => right.includes(role));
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

  const items: PreviewItem[] = [];
  for (let index = 0; index < input.userIds.length; index += 5) {
    const batch = input.userIds.slice(index, index + 5);
    const users = await Promise.all(batch.map((id) => getUser(id, input.tenantId)));
    for (let position = 0; position < batch.length; position++) {
      const userId = batch[position];
      const user = users[position];
      if (!user) {
        items.push({ userId, label: userId, state: "invalid", reason: "User not found in this tenant", beforeRoles: null, targetRoles: roles });
        continue;
      }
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
      items.push({ userId, label: userLabel(user), state, reason, beforeRoles, targetRoles: roles });
    }
  }
  const id = randomUUID();
  await getPool().query(
    `INSERT INTO registration_previews (id, operator_id, tenant_id, application_id, operation, roles, items, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() + interval '15 minutes')`,
    [id, input.operatorId, input.tenantId, input.applicationId, input.operation, JSON.stringify(roles), JSON.stringify(items)],
  );
  return id;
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

export async function confirmPreview(previewId: string, operatorId: string, operatorEmail: string): Promise<string> {
  return transaction(async (client) => {
    const result = await client.query("SELECT * FROM registration_previews WHERE id = $1 AND operator_id = $2 FOR UPDATE", [previewId, operatorId]);
    const preview = result.rows[0];
    if (!preview || preview.status !== "open" || new Date(preview.expires_at).getTime() <= Date.now()) {
      throw new Error("Preview is missing, expired, or already confirmed");
    }
    const items = preview.items as PreviewItem[];
    if (items.some((item) => item.state === "invalid")) throw new Error("Selected users changed. Refresh the application and try again.");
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
        `INSERT INTO registration_job_items (job_id, user_id, user_label, before_roles, target_roles, status, result, completed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $6 = 'skipped' THEN now() ELSE NULL END)`,
        [id, item.userId, item.label, item.beforeRoles ? JSON.stringify(item.beforeRoles) : null,
          JSON.stringify(item.targetRoles), item.state === "skipped" ? "skipped" : "pending", item.reason ?? null],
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

export async function getJob(id: string, operatorId: string): Promise<{ job: Job; items: JobItem[] } | null> {
  if (!uuid.test(id)) return null;
  const result = await getPool().query("SELECT * FROM registration_jobs WHERE id = $1 AND operator_id = $2", [id, operatorId]);
  const row = result.rows[0];
  if (!row) return null;
  const itemRows = await getPool().query("SELECT * FROM registration_job_items WHERE job_id = $1 ORDER BY id", [id]);
  return {
    job: {
      id: row.id, operatorId: row.operator_id, operatorEmail: row.operator_email,
      tenantId: row.tenant_id, applicationId: row.application_id, operation: row.operation,
      roles: row.roles, status: row.status, createdAt: row.created_at,
    },
    items: itemRows.rows.map((item) => ({
      id: Number(item.id), userId: item.user_id, label: item.user_label,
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
  return result.rows.map((row) => ({
    id: row.id, operatorId: row.operator_id, operatorEmail: row.operator_email,
    tenantId: row.tenant_id, applicationId: row.application_id, operation: row.operation,
    roles: row.roles, status: row.status, createdAt: row.created_at,
  }));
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
