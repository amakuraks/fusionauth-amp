import { getConfig } from "./config";
import { unwrapSearchCursor, wrapSearchCursor } from "./search-cursor";

export type Tenant = { id: string; name: string };
export type Application = { id: string; name: string; tenantId: string; roles?: { name: string }[] };
export type User = {
  id: string;
  email?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  tenantId?: string;
  active?: boolean;
  registrations?: { applicationId: string; roles?: string[]; lastLoginInstant?: number }[];
};

export type UserPage = { users: User[]; total: number; nextResults?: string };
export type LoginReport = { total: number; hourlyCounts: { interval: number; count: number }[] };
export type LoginRecord = {
  applicationId: string;
  applicationName?: string;
  instant: number;
  ipAddress?: string;
  loginId?: string;
  userId: string;
};

/** Builds an error carrying FusionAuth's own error codes and messages, never the raw body. */
export async function fusionAuthError(response: Response, label = "FusionAuth request failed"): Promise<Error> {
  let detail = "";
  try {
    const body = (await response.json()) as {
      generalErrors?: { code?: string; message?: string }[];
      fieldErrors?: Record<string, { code?: string; message?: string }[]>;
    };
    const errors = [...(body.generalErrors ?? []), ...Object.values(body.fieldErrors ?? {}).flat()];
    detail = errors.map((error) => [error.code, error.message].filter(Boolean).join(" ")).join("; ").slice(0, 500);
  } catch {
    // FusionAuth sends no JSON body for some statuses, such as 401.
  }
  return new Error(`${label}: ${response.status}${detail ? ` ${detail}` : ""}`);
}

async function apiGet<T>(path: string, tenantId?: string): Promise<T> {
  const config = getConfig();
  const url = new URL(path, config.fusionAuthUrl);
  const response = await fetch(url, {
    headers: {
      Authorization: config.apiKey,
      ...(tenantId ? { "X-FusionAuth-TenantId": tenantId } : {}),
    },
    cache: "no-store",
  });
  if (!response.ok) throw await fusionAuthError(response);
  return (await response.json()) as T;
}

export async function listTenants(): Promise<Tenant[]> {
  const data = await apiGet<{ tenants: Tenant[] }>("/api/tenant");
  return data.tenants.map(({ id, name }) => ({ id, name }));
}

export async function listApplications(tenantId: string): Promise<Application[]> {
  const data = await apiGet<{ applications: Application[] }>("/api/application", tenantId);
  return data.applications
    .filter((app) => app.tenantId === tenantId)
    .map(({ id, name, tenantId, roles }) => ({ id, name, tenantId, roles }));
}

export async function listAllApplications(tenantId: string): Promise<Application[]> {
  const [active, inactiveResponse] = await Promise.all([
    listApplications(tenantId),
    apiGet<{ applications: Application[] }>("/api/application?inactive=true", tenantId),
  ]);
  const applications = new Map(active.map((app) => [app.id, app]));
  for (const app of inactiveResponse.applications) {
    if (app.tenantId === tenantId) applications.set(app.id, app);
  }
  return [...applications.values()];
}

export async function getUser(userId: string, tenantId = getConfig().operatorTenantId): Promise<User | null> {
  const config = getConfig();
  const url = new URL(`/api/user/${encodeURIComponent(userId)}`, config.fusionAuthUrl);
  const response = await fetch(url, {
    headers: { Authorization: config.apiKey, "X-FusionAuth-TenantId": tenantId },
    cache: "no-store",
  });
  if (response.status === 404) return null;
  if (!response.ok) throw await fusionAuthError(response);
  const data = (await response.json()) as { user: User };
  return data.user.tenantId === tenantId ? data.user : null;
}

export async function getUserByEmail(email: string, tenantId: string): Promise<User & { data?: Record<string, unknown> } | null> {
  const config = getConfig();
  const url = new URL("/api/user", config.fusionAuthUrl);
  url.searchParams.set("email", email);
  const response = await fetch(url, {
    headers: { Authorization: config.apiKey, "X-FusionAuth-TenantId": tenantId },
    cache: "no-store",
  });
  if (response.status === 404) return null;
  if (!response.ok) throw await fusionAuthError(response);
  const data = (await response.json()) as { user: User & { data?: Record<string, unknown> } };
  return data.user.tenantId === tenantId ? data.user : null;
}

/** Asks FusionAuth which of these users a bulk delete would affect, without changing anything. */
export async function bulkDeleteDryRun(input: { tenantId: string; userIds: string[]; hardDelete: boolean }): Promise<string[]> {
  const config = getConfig();
  // dryRun goes in the query too, so a server that ignores body parameters still never deletes.
  const response = await fetch(new URL("/api/user/bulk?dryRun=true", config.fusionAuthUrl), {
    method: "DELETE",
    headers: { Authorization: config.apiKey, "X-FusionAuth-TenantId": input.tenantId, "Content-Type": "application/json" },
    body: JSON.stringify({ userIds: input.userIds, dryRun: true, hardDelete: input.hardDelete }),
    cache: "no-store",
  });
  if (!response.ok) throw await fusionAuthError(response);
  const data = (await response.json()) as { dryRun?: boolean; userIds?: string[] };
  if (data.dryRun !== true) throw new Error("FusionAuth did not confirm a dry run");
  return data.userIds ?? [];
}

export async function searchUsers(options: {
  tenantId: string;
  applicationId?: string;
  role?: string;
  identity?: string;
  cursor?: string;
  registrationStatus?: "all" | "registered" | "unregistered";
}): Promise<UserPage> {
  if (options.registrationStatus === "unregistered" && options.role) throw new Error("Role filter requires registered users");
  const url = new URL("/api/user/search", getConfig().fusionAuthUrl);
  url.searchParams.set("numberOfResults", "25");
  const scope = {
    tenantId: options.tenantId,
    applicationId: options.applicationId,
    role: options.role,
    identity: options.identity,
    registrationStatus: options.registrationStatus,
  };
  const cursor = options.cursor ? await unwrapSearchCursor(options.cursor, scope) : null;
  if (cursor) {
    url.searchParams.set("nextResults", cursor);
  } else {
    const must: object[] = [];
    const mustNot: object[] = [];
    if (options.applicationId) {
      const registrationMust: object[] = [{ match: { "registrations.applicationId": options.applicationId } }];
      if (options.role) registrationMust.push({ match: { "registrations.roles": options.role } });
      const registrationQuery = { nested: { path: "registrations", query: { bool: { must: registrationMust } } } };
      if (options.registrationStatus === "unregistered") mustNot.push(registrationQuery);
      else if (options.registrationStatus !== "all" || options.role) must.push(registrationQuery);
    }
    if (options.identity) {
      must.push({ multi_match: {
        query: options.identity.slice(0, 100),
        fields: ["email", "username", "fullName"],
        type: "phrase_prefix",
      } });
    }
    if (must.length || mustNot.length) url.searchParams.set("query", JSON.stringify({ bool: { must, must_not: mustNot } }));
    else url.searchParams.set("queryString", "*");
  }
  const data = await apiGet<UserPage>(`${url.pathname}${url.search}`, options.tenantId);
  return {
    users: data.users.filter((user) => {
      if (user.tenantId !== options.tenantId) return false;
      if (!options.applicationId) return true;
      const registered = user.registrations?.some((registration) =>
        registration.applicationId === options.applicationId && (!options.role || registration.roles?.includes(options.role)),
      ) ?? false;
      if (options.registrationStatus === "unregistered") return !registered;
      if (options.registrationStatus === "all" && !options.role) return true;
      return registered;
    }),
    total: data.total,
    nextResults: data.nextResults ? await wrapSearchCursor(data.nextResults, scope) : undefined,
  };
}

export async function getLoginReport(options: {
  applicationId?: string;
  userId?: string;
  days: number;
}): Promise<{ report: LoginReport; start: Date; end: Date }> {
  const end = new Date();
  const start = new Date(end.getTime() - options.days * 86_400_000);
  const url = new URL("/api/report/login", getConfig().fusionAuthUrl);
  url.searchParams.set("start", String(start.getTime()));
  url.searchParams.set("end", String(end.getTime()));
  if (options.applicationId) url.searchParams.set("applicationId", options.applicationId);
  if (options.userId) url.searchParams.set("userId", options.userId);
  const report = await apiGet<LoginReport>(`${url.pathname}${url.search}`);
  return { report, start, end };
}

export async function searchLoginRecords(userId: string, startRow: number): Promise<{
  records: LoginRecord[];
  hasNext: boolean;
}> {
  const url = new URL("/api/system/login-record/search", getConfig().fusionAuthUrl);
  url.searchParams.set("userId", userId);
  url.searchParams.set("startRow", String(startRow));
  url.searchParams.set("numberOfResults", "21");
  const data = await apiGet<{ logins: LoginRecord[] }>(`${url.pathname}${url.search}`);
  return { records: data.logins.slice(0, 20), hasNext: data.logins.length > 20 };
}
