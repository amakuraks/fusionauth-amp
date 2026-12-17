import { getConfig } from "./config";
import { fusionAuthError } from "./fusionauth";
import type { RegistrationOperation } from "./registration-jobs";

export async function writeRegistration(input: {
  tenantId: string;
  applicationId: string;
  userId: string;
  operation: RegistrationOperation;
  roles: string[];
  jobId: string;
}): Promise<void> {
  const config = getConfig();
  const basePath = `/api/user/registration/${encodeURIComponent(input.userId)}`;
  const path = input.operation === "register" ? basePath : `${basePath}/${encodeURIComponent(input.applicationId)}`;
  const url = new URL(path, config.fusionAuthUrl);
  const method = input.operation === "register" ? "POST" : input.operation === "update" ? "PATCH" : "DELETE";
  const body = input.operation === "register"
    ? { registration: { applicationId: input.applicationId, roles: input.roles }, eventInfo: { data: { managementJobId: input.jobId } } }
    : input.operation === "update" ? { registration: { roles: input.roles } } : undefined;
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: config.apiKey,
      "X-FusionAuth-TenantId": input.tenantId,
      ...(body ? { "Content-Type": input.operation === "update" ? "application/merge-patch+json" : "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw await fusionAuthError(response, "FusionAuth registration request failed");
}

export async function writeRemoteAudit(input: {
  tenantId: string;
  applicationId: string;
  userId: string;
  operation: RegistrationOperation;
  operatorEmail: string;
  jobId: string;
  beforeRoles: string[] | null;
  afterRoles: string[] | null;
}): Promise<string | null> {
  try {
    const config = getConfig();
    const response = await fetch(new URL("/api/system/audit-log", config.fusionAuthUrl), {
      method: "POST",
      headers: { Authorization: config.apiKey, "X-FusionAuth-TenantId": input.tenantId, "Content-Type": "application/json" },
      body: JSON.stringify({ auditLog: {
        insertUser: input.operatorEmail,
        message: `Management plane ${input.operation} registration`,
        data: { targetUserId: input.userId, applicationId: input.applicationId, jobId: input.jobId },
        oldValue: JSON.stringify(input.beforeRoles),
        newValue: JSON.stringify(input.afterRoles),
      } }),
      signal: AbortSignal.timeout(20_000),
    });
    return response.ok ? null : (await fusionAuthError(response, "FusionAuth audit request failed")).message;
  } catch {
    return "FusionAuth audit request could not be completed";
  }
}
