// Read-only release checks: configuration, FusionAuth version and reachability, API key reads, and the job database.
// Prints pass/fail lines only; never prints configuration values or secrets.
import { execFileSync } from 'node:child_process';
import env from '@next/env';

env.loadEnvConfig(process.cwd());

let failed = false;
const pass = (message) => console.log(`PASS  ${message}`);
const fail = (message) => { failed = true; console.error(`FAIL  ${message}`); };
const warn = (message) => console.warn(`WARN  ${message}`);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const names = ['APP_URL', 'FUSIONAUTH_URL', 'FUSIONAUTH_OPERATOR_TENANT_ID', 'FUSIONAUTH_CLIENT_ID', 'FUSIONAUTH_CLIENT_SECRET', 'FUSIONAUTH_API_KEY', 'SESSION_SECRET', 'DATABASE_URL'];
const value = (name) => process.env[name]?.trim() ?? '';
const missing = names.filter((name) => !value(name));
if (missing.length) fail(`Missing configuration: ${missing.join(', ')}`);
else pass('All required settings are present');

if (value('SESSION_SECRET') && value('SESSION_SECRET').length < 32) fail('SESSION_SECRET must be at least 32 characters');
for (const name of ['FUSIONAUTH_OPERATOR_TENANT_ID', 'FUSIONAUTH_CLIENT_ID']) {
  if (value(name) && !uuid.test(value(name))) fail(`${name} must be a UUID`);
}
const retention = value('RETENTION_DAYS') || '365';
if (!/^[1-9]\d*$/.test(retention)) fail('RETENTION_DAYS must be a whole number of days, at least 1');
else pass(`Retention: ${retention} days`);

let fusionAuthUrl;
try {
  fusionAuthUrl = new URL(value('FUSIONAUTH_URL'));
  for (const name of ['APP_URL', 'FUSIONAUTH_URL']) {
    if (new URL(value(name)).protocol !== 'https:') warn(`${name} is not HTTPS; production start-up will refuse it`);
  }
} catch {
  fail('APP_URL and FUSIONAUTH_URL must be absolute URLs');
}

async function call(path, tenantId) {
  const headers = { Authorization: value('FUSIONAUTH_API_KEY'), Accept: 'application/json' };
  if (tenantId) headers['X-FusionAuth-TenantId'] = tenantId;
  return fetch(new URL(path, fusionAuthUrl), { headers, signal: AbortSignal.timeout(10000) });
}

if (fusionAuthUrl && !missing.length) {
  const tenantId = value('FUSIONAUTH_OPERATOR_TENANT_ID');
  try {
    const discovery = await fetch(new URL(`/.well-known/openid-configuration/${tenantId}`, fusionAuthUrl), { signal: AbortSignal.timeout(10000) });
    if (discovery.ok && (await discovery.json()).issuer) pass('OIDC discovery for the operator tenant');
    else fail(`OIDC discovery returned ${discovery.status}`);

    const version = await call('/api/system/version');
    if (version.ok) {
      const { version: number } = await version.json();
      const [major, minor] = String(number).split('.').map(Number);
      if (major > 1 || (major === 1 && minor >= 48)) pass(`FusionAuth version ${number} (1.48.0 or newer is required)`);
      else fail(`FusionAuth version ${number} is older than 1.48.0; cursor pagination will not work`);
    } else {
      fail(`Could not read the FusionAuth version (${version.status}). Give the API key GET on /api/system/version.`);
    }

    const tenants = await call('/api/tenant');
    if (!tenants.ok) fail(`API key cannot list tenants (${tenants.status})`);
    else if (!(await tenants.json()).tenants?.some((tenant) => tenant.id === tenantId)) fail('The operator tenant was not found');
    else pass('API key can list tenants; operator tenant found');

    const application = await call(`/api/application/${value('FUSIONAUTH_CLIENT_ID')}`, tenantId);
    if (!application.ok) fail(`Management application not found in the operator tenant (${application.status})`);
    else if ((await application.json()).application?.active === false) fail('The management application is inactive');
    else pass('Management application found and active');

    const search = await call(`/api/user/search?queryString=*&numberOfResults=1`, tenantId);
    if (search.ok) pass('API key can search users');
    else fail(`User search failed (${search.status})`);
  } catch (error) {
    fail(`FusionAuth is unreachable (${error instanceof Error ? error.name : 'error'})`);
  }
}

if (value('DATABASE_URL')) {
  try {
    execFileSync(process.execPath, ['scripts/check-db.mjs'], { stdio: 'inherit' });
  } catch {
    failed = true;
  }
}

console.log(failed ? 'Preflight failed.' : 'Preflight passed. Write permissions are not tested; see docs/runbook.md.');
process.exitCode = failed ? 1 : 0;
