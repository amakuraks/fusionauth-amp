import { randomBytes } from "node:crypto";
import { getConfig } from "./config";
import { fusionAuthError } from "./fusionauth";
import type { ImportRow, JobOperation, RegistrationOperation } from "./jobs";

async function send(input: { method: string; path: string; tenantId: string; body?: unknown; contentType?: string }): Promise<Response> {
  const config = getConfig();
  return fetch(new URL(input.path, config.fusionAuthUrl), {
    method: input.method,
    headers: {
      Authorization: config.apiKey,
      "X-FusionAuth-TenantId": input.tenantId,
      ...(input.body ? { "Content-Type": input.contentType ?? "application/json" } : {}),
    },
    body: input.body ? JSON.stringify(input.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
}

export async function writeRegistration(input: {
  tenantId: string;
  applicationId: string;
  userId: string;
  operation: RegistrationOperation;
  roles: string[];
  jobId: string;
}): Promise<void> {
  const basePath = `/api/user/registration/${encodeURIComponent(input.userId)}`;
  const response = await send({
    tenantId: input.tenantId,
    path: input.operation === "register" ? basePath : `${basePath}/${encodeURIComponent(input.applicationId)}`,
    method: input.operation === "register" ? "POST" : input.operation === "update" ? "PATCH" : "DELETE",
    body: input.operation === "register"
      ? { registration: { applicationId: input.applicationId, roles: input.roles }, eventInfo: { data: { managementJobId: input.jobId } } }
      : input.operation === "update" ? { registration: { roles: input.roles } } : undefined,
    contentType: input.operation === "update" ? "application/merge-patch+json" : undefined,
  });
  if (!response.ok) throw await fusionAuthError(response, "FusionAuth registration request failed");
}

/** Deactivates (soft delete) or permanently deletes one user. A missing user is reported as false. */
export async function deleteUser(input: { tenantId: string; userId: string; hardDelete: boolean }): Promise<boolean> {
  const response = await send({
    tenantId: input.tenantId,
    method: "DELETE",
    path: `/api/user/${encodeURIComponent(input.userId)}${input.hardDelete ? "?hardDelete=true" : ""}`,
  });
  if (response.status === 404) return false;
  if (!response.ok) throw await fusionAuthError(response, "FusionAuth user delete request failed");
  return true;
}

/** Meets common tenant password rules (length and character classes); nobody ever sees it. */
function hiddenPassword(): string {
  return `${randomBytes(24).toString("base64url")}Aa1!`;
}

/** Creates a user, and its registration when an application is given, in one FusionAuth call. Returns the new user ID. */
export async function createImportedUser(input: {
  tenantId: string;
  applicationId: string | null;
  row: ImportRow;
  jobId: string;
}): Promise<string> {
  const user = {
    email: input.row.email,
    firstName: input.row.firstName || undefined,
    lastName: input.row.lastName || undefined,
    password: hiddenPassword(),
    // Lets a retry recognise a user created by an earlier attempt of this job.
    data: { managementImportJobId: input.jobId },
  };
  const response = input.applicationId
    ? await send({ tenantId: input.tenantId, method: "POST", path: "/api/user/registration",
      body: { user, registration: { applicationId: input.applicationId, roles: input.row.roles } } })
    : await send({ tenantId: input.tenantId, method: "POST", path: "/api/user", body: { user } });
  if (!response.ok) throw await fusionAuthError(response, "FusionAuth user create request failed");
  const data = (await response.json()) as { user?: { id?: string } };
  if (!data.user?.id) throw new Error("FusionAuth did not return the new user ID");
  return data.user.id;
}

const auditMessages: Record<JobOperation, string> = {
  register: "Management plane register registration",
  update: "Management plane update registration",
  unregister: "Management plane unregister registration",
  deactivate: "Management plane deactivate user",
  delete: "Management plane permanently delete user",
  import: "Management plane import user",
};

export async function writeRemoteAudit(input: {
  tenantId: string;
  applicationId: string | null;
  userId: string | null;
  operation: JobOperation;
  operatorEmail: string;
  jobId: string;
  beforeRoles: string[] | null;
  afterRoles: string[] | null;
}): Promise<string | null> {
  try {
    const response = await send({
      tenantId: input.tenantId,
      method: "POST",
      path: "/api/system/audit-log",
      body: { auditLog: {
        insertUser: input.operatorEmail,
        message: auditMessages[input.operation],
        data: { targetUserId: input.userId, applicationId: input.applicationId, jobId: input.jobId },
        oldValue: JSON.stringify(input.beforeRoles),
        newValue: JSON.stringify(input.afterRoles),
      } },
    });
    return response.ok ? null : (await fusionAuthError(response, "FusionAuth audit request failed")).message;
  } catch {
    return "FusionAuth audit request could not be completed";
  }
}
