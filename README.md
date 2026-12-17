# FusionAuth Advanced Management Plane

The operator workspace authenticates staff with FusionAuth, switches tenants, shows applications and users, and runs reviewed registration jobs. [docs/spec.md](docs/spec.md) is the single source of truth for behavior and delivery stages; this README covers setup.

## Requirements

- Node.js 22 or newer
- A FusionAuth instance reachable from this server
- A dedicated FusionAuth application in an operator tenant, with OAuth Authorization Code enabled and PKCE required
- A registration to the dedicated management application for each operator
- A **global** FusionAuth API key with `GET` access to `/api/tenant`, `/api/application`, `/api/user`, `/api/user/search`, `/api/report/login`, and `/api/system/login-record/search`; Stage 3 also requires `POST`, `PATCH`, and `DELETE` access to `/api/user/registration`; Stage 4 also requires `POST` and `DELETE` on `/api/user` and `DELETE` on `/api/user/bulk`
- PostgreSQL 14 or newer for registration jobs

The one key must remain global to work across tenants. It is held only by the server. Keep the management plane private until its operator access has been exercised against your instance.

## Configure FusionAuth

1. Create an application for this management plane in the tenant that contains operator accounts. Record its application ID as `FUSIONAUTH_CLIENT_ID` and that tenant's ID as `FUSIONAUTH_OPERATOR_TENANT_ID`.
2. Under its OAuth settings, enable Authorization Code, require PKCE, use a confidential client, and allow `http://localhost:3000/auth/callback` as a redirect URL for local development. Use the deployed HTTPS URL in production. Sign-out reuses this allowed callback URL after ending the FusionAuth SSO session.
3. Register each allowed operator to the management application. No application role is required; a registered, active operator can use every dashboard action.
4. Create the global API key described above. Add `POST` on `/api/system/audit-log` if you want FusionAuth audit entries. Do not grant API-key management permissions.

|Endpoint|GET|POST|PUT|PATCH|DELETE|
|---|---|---|---|---|---|
|/api/application|✓| | | | |
|/api/report/login|✓| | | | |
|/api/system/audit-log| |✓| | | |
|/api/system/login-record/search|✓| | | | |
|/api/tenant|✓| | | | |
|/api/user|✓|✓| | |✓|
|/api/user/bulk| | | | |✓|
|/api/user/registration| |✓| |✓|✓|
|/api/user/search|✓| | | | |

## Run

Copy `.env.example` to `.env.local`, enter the instance URL, application credentials, API key, and a random `SESSION_SECRET` of at least 32 characters. Do not commit `.env.local`.

```sh
npm install
npm run dev
```

Open `http://localhost:3000`. The browser is redirected to FusionAuth sign-in. A successful login returns to the tenant overview. An account without a registration to the management application sees an access-denied page.

Sign out from the sidebar to clear the management session and FusionAuth SSO session. The browser returns to a public signed-out page with a **Sign in again** link.

Run `npm run typecheck` and `npm run build` before deployment. The production build requires HTTPS for both `APP_URL` and `FUSIONAUTH_URL`.

## Docker

Build from this directory. The image runs the web server on port 3000 by default; run the worker as a separate container with the same runtime environment and PostgreSQL database.

```sh
docker build -t famp-fs .
docker run --rm --env-file deployment.env famp-fs npm run db:migrate
docker run --rm -p 3000:3000 --env-file deployment.env famp-fs
docker run --rm --env-file deployment.env famp-fs npm run worker
```

Supply secrets through the runtime environment, not Docker build arguments. Set `APP_URL` and `FUSIONAUTH_URL` to HTTPS URLs reachable from the containers, and make `DATABASE_URL` reachable from both web and worker containers. The `.dockerignore` excludes local environment files from the build context.

## Stage 3: registration jobs

1. Create an empty PostgreSQL database and set `DATABASE_URL` in `.env.local` or `.env`. Run `npm run db:migrate`, then `npm run db:check` to verify the connection and schema. Restart the web server after changing environment variables.
2. Add `POST`, `PATCH`, and `DELETE` registration permissions to the key in `FUSIONAUTH_API_KEY`. The app sends the selected tenant ID in `X-FusionAuth-TenantId`; FusionAuth controls which tenants and methods the key can access. Add `POST` on `/api/system/audit-log` if you want native FusionAuth audit entries; the local database always records processed job items and shows an audit warning if the API call fails.
3. Run the web app and `npm run worker` as separate long-running processes using the same environment and database. The worker handles up to three items at once, rechecks the operator's management application registration, and recovers expired leases after two minutes.

Open an application overview. Separate unregistered and registered tables show the tenant users for that application, with UUIDs in their own column. Each table has independent identity search, paging, and selection; the registered table also shows direct roles and last login and has a role filter. Select rows or all matching users (up to 100), then use the compact **With selected** toolbar below that table. The unregistered table offers Register with selected roles. The registered table offers Update roles and Delete registration. Apply opens a confirmation dialog listing the exact users and role effect; confirming validates and queues the job directly. Selection persists while paging and clears when filters change. A job only starts when every target validates and at least one change is ready. The job page shows outcomes and offers a CSV download; failed items can be retried without requeuing successful items. Without job storage, the tables remain available as read-only views.

The Stage 3 code was checked with a local PostgreSQL database and mock FusionAuth server. You can repeat this with `npm run test:stage3` against a **local disposable database whose name ends in `_test`** after running the migration there. Before enabling writes in your FusionAuth instance, verify its version and the registration and audit permissions, then exercise register, role update, unregister, and retry with disposable users in a dedicated tenant. No live writes have been performed by this development session.

## Stage 4: import and user lifecycle

1. Run `npm run db:migrate` again; it adds the Stage 4 columns and is safe to rerun. `npm run db:check` reports missing Stage 4 columns.
2. Add `POST` and `DELETE` on `/api/user` and `DELETE` on `/api/user/bulk` to the API key. `DELETE /api/user/bulk` is only ever called as a dry run; deletes go through `DELETE /api/user/{userId}`.
3. Restart the web app and the worker.

**Deactivate and permanently delete:** On the Users page, select users and use **With selected**. Validation rejects the signed-in operator's own account, checks every target in the tenant, and requires FusionAuth's dry run to return exactly the selected users. Permanent delete asks the operator to type the number of selected users.

**Import:** On the Users page, choose **Import users**, download the template, fill the `users` sheet, optionally choose an application, and validate. Every row is listed with its spreadsheet row number and outcome. Any error blocks the import; existing emails are skipped. New users get a random password nobody sees and no set-password email, so they sign in after using **Forgot password**. Tenant email verification settings still apply.

`npm run test:stage4` repeats the mock-server check against a local `_test` database. Before using Stage 4 on real data, try import, deactivate, permanent delete, and retry with disposable users in a dedicated tenant.

## Stage 5: release

Follow [`docs/runbook.md`](docs/runbook.md) to deploy, upgrade, back up, and rotate secrets. Before each release:

- `npm run preflight` runs read-only checks of configuration, FusionAuth (version 1.48.0 or newer), the API key, and the database. It needs GET on `/api/system/version` added to the API key.
- `GET /api/health` is the load balancer liveness check.
- The worker purges finished jobs and audit events older than `RETENTION_DAYS` (default 365).
- `npm run test:stage5` checks the purge against a local `_test` database.
