# FusionAuth Advanced Management Plane — Application Specification

**Status:** Active. Stages 1–4 are implemented; Stage 5 release tooling and the runbook are in place, and the release checks on a disposable instance remain. Stage 3 register, role update, and unregister succeeded on the target instance; a live retry of failed items remains to be exercised. Stage 4 import, bulk deactivate, and bulk permanent delete succeeded on the target instance.

This file is the single source of truth for product behavior, security rules, architecture, acceptance criteria, and delivery stages. The README contains setup instructions. Any change to scope or behavior must update this file with the implementation.

## 1. Purpose and boundaries

The app is an operator workspace for one FusionAuth instance. Authorized staff can inspect tenants, applications, users, registrations, roles, and login activity; run reviewed bulk changes; and import new users from an Excel template.

FusionAuth is the source of truth for tenants, applications, users, registrations, and login data. This app owns job state, import results, and its own audit trail. It does not replace the FusionAuth Admin UI or implement an identity provider.

| Term | Meaning |
| --- | --- |
| Tenant | A FusionAuth tenant containing users and applications. |
| Registration | The association between a user and an application. Direct application roles are stored here. |
| Operator | A person signed in to this app through its dedicated FusionAuth application. |
| Target user | A FusionAuth user being viewed or changed. |
| Job | A durable bulk operation with one result per target. |

## 2. Deployment and technology

- One FusionAuth instance is configured per deployment. Operators cannot enter an arbitrary instance URL or API key in the browser.
- Next.js, React, and TypeScript provide the UI and server-side API boundary. FusionAuth management requests run only on the server.
- The UI uses Tailwind CSS v4 and shadcn/ui components (`src/components/ui`) with the tweakcn "Light Green" theme, Inter, and JetBrains Mono.
- The Docker image runs the web server by default and supports a separate worker container from the same image. Web and worker receive secrets at runtime and share PostgreSQL; database migrations run as an explicit deployment step. Local environment files are excluded from the Docker build context.
- Operator sign-in uses OpenID Connect Authorization Code with PKCE and a dedicated FusionAuth application. The server validates state, nonce, token signature, issuer, audience, and expiration.
- PostgreSQL stores short-lived validation snapshots, jobs, job items, and audit events. Validation snapshots are internal records; operators do not visit a preview page. A separate worker processes durable jobs with bounded concurrency. PostgreSQL is not a second user directory.
- XLSX is the required import format. A server-side parser validates every row before a write. CSV support is optional and outside the initial scope.
- The target instance uses Elasticsearch for user search. The UI must tolerate a temporarily unavailable search index and note that recent changes may take a moment to appear in search results. Record the exact FusionAuth version during deployment verification; cursor pagination requires FusionAuth 1.48.0 or newer.

## 3. Security and operator access

### 3.1 Authentication

- Operators authenticate through the dedicated management application in a configured operator tenant.
- A registration to the dedicated management application grants access to every dashboard action. No application role is required.
- An inactive operator, a user without that registration, or a user with an invalid or expired session receives no management data.
- Sessions use an encrypted, HTTP-only, SameSite cookie. They expire no later than the FusionAuth ID token, with a one-hour maximum. Every protected request checks the operator's current active state and management application registration.
- Sign-out clears the management session, ends the FusionAuth SSO session through `/oauth2/logout`, and returns to a public signed-out page. The existing OAuth callback URL is used as the allowed post-logout redirect before forwarding to that page.
- The worker rechecks the operator's active state and management application registration before each queued write.

### 3.2 Tenant and target boundaries

- Every write resolves and checks the target tenant, application, and user server-side before calling FusionAuth. Cross-tenant targets are rejected even if the API key could reach them.
- FusionAuth API key permissions control which tenant resources and methods the management plane can access. Use one global key for reads, registration writes, and optional native audit entries, with only the required endpoint methods. Send the selected tenant ID in `X-FusionAuth-TenantId`. Do not enable API-key management permissions.
- API keys and client secrets stay on the server, are never logged or sent to the browser, and are supplied by the deployment environment or secret manager. Production traffic uses HTTPS.

## 4. Read-only features

### 4.1 Connection, tenants, and applications

- Connect to the configured FusionAuth instance through its API key. Show a clear connection or authorization error if the instance is unavailable or rejects the key; never expose raw sensitive response bodies.
- List all visible tenants in a plain select control directly below the app name in the sidebar, without an enclosing card. Choosing a tenant opens that tenant's overview. Validate a tenant ID from the URL against the tenant list before using it.
- Detail-page breadcrumbs include a Back control to the parent view. A user opened from an application returns to that application; otherwise the user returns to the tenant user list.
- All screens display the selected tenant. Application lists and later searches are scoped to its ID.
- During dashboard navigation, show a loading overlay over the whole content column; keep the sidebar visible. There is no top bar. Remove the overlay when the new page is ready, and respect reduced-motion preferences.
- The layout works on phones and tablets. Below 768px the sidebar becomes a drawer opened from a slim bar at the top of the content; on wider screens it can be collapsed. Headings, filters, metrics, and pagination stack on narrow screens, and wide tables scroll horizontally inside their card.
- List active applications in the selected tenant with name, ID, and available direct role names.

### 4.2 Per-application view

For each application in the selected tenant, show:

- The application overview shows separate paginated tables for tenant users who are unregistered and registered to that application. Both show identity, a dedicated UUID column, active state, a link to user detail, and identity search. The registered table also shows **direct registration roles**, last login, and a role filter. Group-inherited roles are not silently presented as direct roles.
- Search by identity and direct role where the configured FusionAuth search engine supports it. State limitations are visible; a partial page is never labeled as all users.
- Login count for a selected date range from FusionAuth's Report API, with the range and time zone shown.
- Both overview tables have independent filters, paging, and selection. When job storage is configured, each has a compact "With selected" toolbar directly below pagination, with the relevant action, a collapsed multi-role picker when roles apply, and an Apply button. The unregistered table offers Register with selected direct roles. The registered table offers Update roles (replacing the direct-role set) and Delete registration. Apply opens an in-page confirmation dialog with the operation, role effect, exact selected users, and target count. Confirming validates and queues the job in one server request, then opens the job results page. There is no separate bulk registration or preview page and users do not enter UUIDs manually.
- Both tables have a maximum visible height and scroll internally while their headings and pagination remain visible.

“Unregister from application” removes the registration and application access. It does **not** delete the user account or other registrations.

### 4.3 Per-user view

For each user in the selected tenant, show:

- Identity, ID, active state, all existing application registrations, and direct roles.
- Login count for a selected date range and paginated login history where FusionAuth retains records.
- A change timeline for operations made **through this management plane**, with operator, action, target, time, job ID if relevant, outcome, and safe before/after detail.
- Login history and change audit content have a maximum visible height and scroll internally when long.

FusionAuth's native audit log records Admin UI actions but does not automatically record direct API-key changes. Native entries may be linked where a reliable target-user ID exists. The app must not claim that its per-user timeline includes every change made outside this plane. Login history is separate from change audit history.

### 4.4 All-users view

- Page through users in the selected tenant and select explicit user IDs for a bulk job.
- Keep selection, filters, tenant, and target count visible through confirmation.
- When job storage is configured, the user directory has the same selection controls as the application tables (page selection, select all matching up to 100, selection kept across pages and cleared when the search changes) and a "With selected" toolbar offering Deactivate and Permanently delete. An **Import users** button opens the Excel import screen.

## 5. Shared bulk workflow

Every mutation follows **select or upload → confirm → validate and queue → execute → review results**. Selection and confirmation do not modify FusionAuth.

- A confirmation names the tenant, application if relevant, operation, requested roles, and exact target IDs/count. The server validates the confirmed IDs and roles before creating the job; invalid or changed targets block the job. A changing search result never expands the selected target set.
- A confirmed job stores immutable input, operator ID, tenant ID, creation time, status, and per-target outcomes. Status values are `pending`, `running`, `completed`, `partial`, and `failed`.
- The worker uses bounded concurrency. Each item records success, skipped, or failed with a useful, safe reason. FusionAuth mutations are not assumed to be one transaction.
- A retry rechecks current FusionAuth state and the operator's management application registration; successful items are never repeated. Partial outcomes remain visible.
- Every attempted write creates a local audit event. Successful API changes also create a FusionAuth audit entry where the credentials permit it. Audit write failure is surfaced in job results.
- Operators can download a row-level result report. Retention is configurable, and audit records avoid unnecessary personal data.

### 5.1 Registration jobs

- **Bulk register:** Existing users from one tenant, one application, and an explicit set of valid role names. Already registered users are skipped with a reason; their roles are not overwritten implicitly.
- **Bulk update:** Existing registrations and an explicit final set of direct role names. Confirmation states that target roles replace current direct roles. The update preserves unrelated registration fields. Missing registrations and invalid roles fail validation where possible.
- **Bulk unregister:** Existing registrations for one application. Confirmation states that user accounts and other registrations remain. The worker removes only the selected registrations.
- All three reject targets belonging to another tenant.

### 5.2 User lifecycle jobs

- **Bulk deactivate:** Soft-deletes the selected users. FusionAuth keeps their data, blocks sign-in, and can reactivate them. Users who are already inactive are skipped with a reason.
- **Bulk permanent delete:** Hard-deletes the selected users. The confirmation dialog names the irreversible action and the exact target count, and the operator must type that count; the server rejects the job if the typed count does not match. Never infer permanent deletion from deactivate.
- The signed-in operator's own account is always rejected as a target, at validation and again by the worker. Other operators are not protected: the user chose operator-only protection on 2026-12-17.
- Validation checks every target in the tenant, then asks FusionAuth's Bulk Delete API for a dry run (`dryRun=true` in both the query and the body) over the ready targets. The job is blocked unless the dry run returns exactly those users. The worker then deactivates or deletes each user individually through `DELETE /api/user/{userId}`, so every target gets its own result, retry, and audit entry.
- Execute against the exact user IDs shown in confirmation; a changing search result must not expand the target set.

## 6. Excel user import

- Provide a downloadable, versioned `.xlsx` template. The initial columns are `email` (required), `firstName` and `lastName` (optional), and `roles` (optional, comma-separated names for the selected application). The operator chooses the destination tenant and optional application in the UI; workbook cells cannot choose them.
- No password or API key column is accepted; a header containing a password column is rejected. Each new user gets a random password that is never stored or shown, and no set-password email is sent; users set their own password through FusionAuth's forgot-password flow. The user chose this on 2026-12-17. Tenant email verification settings still apply.
- Before confirmation, validate file type and size, headers, duplicate rows, email format, required fields, roles, application/tenant association, and conflicts with existing users. Show row-numbered errors and exact create/skip counts.
- Import is for **new users**. Existing-user rows are skipped with a conflict reason; they are not silently updated or registered. Use the registration workflow for existing users.
- Process confirmed rows as a durable job with per-row outcomes and a downloadable result. Each row is created with one FusionAuth call: `POST /api/user/registration` when an application is selected (user and registration together, so there is no created-but-unregistered state), otherwise `POST /api/user`. The Import Users API is not used.
- Limits: one `.xlsx` file of at most 1 MB, at most 500 user rows, and a workbook that expands to at most 20 MB and 100 zip entries. The header row must be exactly `email, firstName, lastName, roles` on a sheet named `users`; the template also has an `about` sheet with the version. Any row error blocks the whole import; the operator fixes the file and uploads again. Validation snapshots expire after 15 minutes.
- A created user is tagged with the job ID in `user.data.managementImportJobId`, so a retry recognises a user created by an earlier attempt instead of skipping it as a conflict.

## 7. Local data and integration boundaries

| Local record | Required fields |
| --- | --- |
| Job | ID, type, operator ID, tenant ID, application ID if any, immutable input reference, status, timestamps, summary counts. |
| Job item | Job ID, target user ID or spreadsheet row, requested change, status, attempts, safe error/result, timestamps. |
| Audit event | Actor ID, tenant ID, target type/ID, action, outcome, job/item ID, time, safe before/after detail. |

Use FusionAuth APIs for tenant and application retrieval, user search, registration CRUD, user lifecycle, login reports and records, and audit entry creation. Do not write directly to FusionAuth's database. Handle pagination and result limits explicitly.

## 8. Delivery stages and acceptance

### Stage 1 — Secure read-only foundation

**Status:** Operator login, tenant listing, and application listing verified by the user against the target instance.

Configure one instance; sign operators in with OIDC Authorization Code and PKCE; require an active account and a registration to the management application; list tenants and active applications.

**Acceptance:** A registered operator can browse tenant applications. An unregistered or inactive user cannot view management data. No API key reaches the browser.

### Stage 2 — User, registration, and metric views

**Status:** Read-only pages implemented. Live API checks passed for application-scoped user search, cursor pagination, user detail, login reports, login records, and inactive applications. UI review is pending.

Add paginated user lists, direct roles, user registrations, retained login records, and application/user login reports. Verify behavior against the target FusionAuth version and search engine.

**Acceptance:** Counts, pages, registrations, and report values match FusionAuth for sampled tenants, applications, and users. Search limitations are visible.

### Stage 3 — Durable bulk registration changes

**Status:** Implemented. Type checking, production build, and PostgreSQL migration passed. On 2026-12-17, `npm run test:stage3` passed against the local `fa_management_test` database and a mock FusionAuth server, covering tenant validation, a registration-only operator, register/update/unregister writes, retry of failed items, operator revocation, and local and remote audit records. On 2026-12-17 the user ran register, role update, and unregister successfully against the target FusionAuth instance. A live retry of failed items has not been exercised yet.

Add PostgreSQL, worker, in-page confirmation, internal validation snapshots, per-item audit records, bulk register/update/unregister, result downloads, and safe retries.

**Stage 3 behavior:** An operator selects 1–100 tenant users in either the unregistered or registered table for the application. Check all selects the current page; an explicit select-all-matching control captures exact IDs when that table's filtered result has at most 100 users. Selection persists across pages of the same filter and clears when filters change. The unregistered table offers Register with target direct roles. The registered table offers Delete registration and Update roles; Update replaces the final direct-role set. Apply opens a confirmation dialog listing every selected user and the action's role effect. On confirmation, one server request validates tenant membership, application membership, roles, and registration state, records the exact targets, and queues a job; invalid targets block the job. Already registered or unchanged targets are recorded as skipped. The worker runs up to three items concurrently and rechecks the operator's management application registration, application, roles, tenant membership, and registration state before each write. It uses `FUSIONAUTH_API_KEY` and sends the target tenant ID in `X-FusionAuth-TenantId`. Direct roles are replaced through a merge patch that preserves other registration fields. Every worker attempt creates a local audit event. A FusionAuth audit write uses the same key; a missing permission or failed call appears in results. The operator can download CSV results and manually retry failed items. Successful and skipped items are never requeued.

**Acceptance:** Every confirmed target has a visible result. A partial failure is recoverable without repeating successful writes or crossing tenants.

### Stage 4 — Import and user lifecycle

**Status:** Implemented on 2026-12-17. Type checking and the production build pass. `npm run test:stage4` passed against the local `fa_management_test` database and a mock FusionAuth server. It covers workbook parsing, import validation, import with registration and retry, the own-account guard, the dry-run check, deactivate, permanent delete, and audit records. On 2026-12-17 the user ran an import, a bulk deactivate, and a bulk permanent delete successfully against the target instance. The first import failed because a Stage 3 worker was still running; restarting the worker after upgrading is required. The same work fixed a worker race in which a multi-item job could stay `running` after its last item finished.

Add the XLSX template, row validation, confirmation and import job; bulk deactivate and permanent delete with exact-ID confirmation and server-side dry-run validation. FusionAuth API key permissions govern the available write operations.

**Acceptance:** Operators can review exact targets and download row-level results. An unapproved or changed target set cannot execute.

### Stage 5 — Hardening and release

**Status:** In progress. Added on 2026-12-17:
- `docs/runbook.md`: deployment, upgrade, rollback, backup and restore, retention, logs, limits, secret rotation, and a release checklist.
- `npm run preflight`: read-only checks of configuration, OIDC, FusionAuth version, API key reads, and the database.
- `GET /api/health`: liveness that reports only PostgreSQL reachability.
- An hourly retention purge in the worker, controlled by `RETENTION_DAYS` (default 365).

`npm run test:stage5` passed against `fa_management_test`. The release image built, served `/api/health`, and contained no env files.

Remaining for release:
- Give the API key GET on `/api/system/version`; preflight got 401 there, so the FusionAuth version is not yet recorded.
- Confirm the licence plan.
- Run the runbook §10 checks on a disposable instance.

Test with a disposable multi-tenant FusionAuth instance, including unregistered or deregistered operators, expired sessions, partial failures, and retries. Set limits, retention, logs, backup/recovery steps, and secret rotation guidance. Verify production version and licensing.

**Acceptance:** A deployment runbook and tested release candidate are available.

## 9. Current implementation and deployment inputs

The repository implements Stages 1–4 with Next.js 16.5.2, `jose`, PostgreSQL, Tailwind CSS v4 with shadcn/ui, and `read-excel-file`/`write-excel-file` for workbooks. The user verified operator login, tenant listing, and application listing. Read-only API checks passed for user search, cursor pagination, user detail, login reports, login records, and inactive applications. The Stage 2 UI awaits user review. The Stage 3 smoke test passed against a mock FusionAuth server on 2026-12-17, and the user ran register, role update, and unregister successfully against the target instance the same day; a live retry of failed items remains. The Stage 4 smoke test passed against a mock FusionAuth server on 2026-12-17; the user ran import, deactivate, and permanent delete successfully against the target instance the same day. Stage 5 tooling is implemented; its live release checks remain.

The instance URL, operator tenant ID, management application ID and client secret, global API key, session secret, and PostgreSQL URL belong in environment variables. Do not commit secrets. Stage 3 requires registration methods on the API key; Stage 4 also requires `POST /api/user`, `DELETE /api/user`, and `DELETE /api/user/bulk`. Run `npm run db:migrate` again after upgrading to Stage 4. Stage 5 adds GET on `/api/system/version` for preflight and the optional `RETENTION_DAYS`. Deployment steps are in `docs/runbook.md`. The target uses Elasticsearch for user search; its FusionAuth version has not yet been supplied.

## 10. Integration references

These references explain API constraints; this file defines the app's required behavior.

- [API key and tenant scoping](https://fusionauth.io/docs/apis/authentication)
- [User search](https://fusionauth.io/docs/apis/users/search)
- [Registration APIs](https://fusionauth.io/docs/apis/registrations/)
- [Bulk Delete Users API](https://fusionauth.io/docs/apis/users/bulk-delete)
- [Import Users API](https://fusionauth.io/docs/apis/users/import)
- [Login Report API](https://fusionauth.io/docs/apis/reports/retrieve-login-report)
- [Search Login Records API](https://fusionauth.io/docs/apis/login/search)
- [Audit Log API](https://fusionauth.io/docs/apis/audit-logs/)
