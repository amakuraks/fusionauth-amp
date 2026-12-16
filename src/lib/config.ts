export type Config = {
  appUrl: URL;
  fusionAuthUrl: URL;
  operatorTenantId: string;
  clientId: string;
  clientSecret: string;
  apiKey: string;
  sessionSecret: string;
};

let cached: Config | undefined;

export function getConfig(): Config {
  if (cached) return cached;

  const required = (name: string): string => {
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`Missing configuration: ${name}`);
    return value;
  };

  const appUrl = new URL(required("APP_URL"));
  const fusionAuthUrl = new URL(required("FUSIONAUTH_URL"));
  const operatorTenantId = required("FUSIONAUTH_OPERATOR_TENANT_ID");
  const clientId = required("FUSIONAUTH_CLIENT_ID");
  const sessionSecret = required("SESSION_SECRET");

  if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operatorTenantId)) {
    throw new Error("FUSIONAUTH_OPERATOR_TENANT_ID must be a UUID");
  }
  if (process.env.NODE_ENV === "production" && (appUrl.protocol !== "https:" || fusionAuthUrl.protocol !== "https:")) {
    throw new Error("APP_URL and FUSIONAUTH_URL must use HTTPS in production");
  }

  cached = {
    appUrl,
    fusionAuthUrl,
    operatorTenantId,
    clientId,
    clientSecret: required("FUSIONAUTH_CLIENT_SECRET"),
    apiKey: required("FUSIONAUTH_API_KEY"),
    sessionSecret,
  };
  return cached;
}
