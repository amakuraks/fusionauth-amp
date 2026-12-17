# Deployment runbook

How to deploy, upgrade, back up, and operate the FusionAuth Advanced Management Plane. `docs/spec.md` defines the required behavior; this file covers operations.

## 1. Requirements

- FusionAuth 1.48.0 or newer, using Elasticsearch for user search. Cursor pagination needs 1.48.0.
- PostgreSQL 13 or newer, with a dedicated database and user.
- Docker, or Node.js 22 to run without containers.
- HTTPS for the app and FusionAuth. In production, the app refuses to start with an `http:` URL.

The app uses FusionAuth's user, registration, bulk-delete (dry run only), report, login-record, and audit-log APIs. These are part of FusionAuth's free Community plan. Before release, confirm the plan and version shown in the FusionAuth admin UI and record them in §9 of the spec.

## 2. FusionAuth setup

1. **Operator tenant.** Choose the tenant that holds operator accounts.
2. **Management application.** Create an application in that tenant:
   - Enable the Authorization Code grant, and require PKCE.
   - Authorized redirect URL: `https://<app>/auth/callback`.
   - Logout URL: `https://<app>/auth/callback`. The app forwards from there to its signed-out page.
   - Register each operator to this application. A registration grants full access; no role is needed.
3. **API key.** Create one global key with only these endpoint methods:

| Endpoint | Methods |
| --- | --- |
| `/api/tenant`, `/api/application`, `/api/user/search`, `/api/report/login`, `/api/system/login-record/search`, `/api/system/version` | GET |
| `/api/user` | GET, POST, DELETE |
| `/api/user/bulk` | DELETE (the app only sends dry runs) |
| `/api/user/registration` | POST, PATCH, DELETE |
| `/api/system/audit-log` | POST (optional; adds native audit entries) |

Do not grant API key management permissions.

## 3. Configuration

Supply these as runtime environment variables or from a secret manager. Never bake them into the image; `.dockerignore` excludes env files.

| Variable | Notes |
| --- | --- |
| `APP_URL` | Public HTTPS URL of the app. |
| `FUSIONAUTH_URL` | HTTPS URL of FusionAuth. |
| `FUSIONAUTH_OPERATOR_TENANT_ID` | Operator tenant UUID. |
| `FUSIONAUTH_CLIENT_ID`, `FUSIONAUTH_CLIENT_SECRET` | Management application. Secret. |
| `FUSIONAUTH_API_KEY` | Secret. |
| `SESSION_SECRET` | 32+ random characters, for example `openssl rand -base64 48`. Secret. |
| `DATABASE_URL` | PostgreSQL connection string. Secret. |
| `RETENTION_DAYS` | Days to keep finished jobs, job items, and local audit events. Default 365. |

The web container and the worker container need the same values.

## 4. First deployment

`docker-compose.yml` is a suggested stack with PostgreSQL, a one-shot migration, the web server, and one worker. Its header comment gives the commands. The steps below are the same deployment with plain `docker run`.

Run these steps in order.

1. Build the image: `docker build -t famp:<version> .`
2. Create the schema. The command is idempotent:
   `docker run --rm --env-file <env> famp:<version> npm run db:migrate`
3. Run the read-only checks. They must end with `Preflight passed.`:
   `docker run --rm --env-file <env> famp:<version> npm run preflight`
4. Start the web server: `docker run -d --env-file <env> -p 3000:3000 famp:<version>`
5. Start one worker: `docker run -d --env-file <env> famp:<version> npm run worker`. It logs `Job worker started; keeping finished jobs and audit events for N days`.
6. Point the load balancer health check at `GET /api/health`. It returns 200 when PostgreSQL is reachable and 503 when it is not, and reveals nothing else.
7. Sign in as an operator, then work through the release checks in §10.

Preflight does not test write permissions. The release checks in §10 do.

## 5. Upgrades

1. Back up the database (§6).
2. Build the new image and run `npm run db:migrate` from it. Migrations only add columns or relax constraints, and they are safe to rerun.
3. Run `npm run preflight`.
4. Replace the web container **and the worker container**. An old worker keeps running old code: after the Stage 4 upgrade, a stale Stage 3 worker failed imports with "Application no longer belongs to this tenant".
5. Retry any job items that failed during the switch. Retry is safe (§8).

To stop a worker, send SIGTERM (`docker stop`). The worker finishes the item in progress and exits. If it is killed instead, the item's 2-minute lease expires and another worker picks the item up again.

**Rollback:** run the previous image. Previous versions do not understand job types added later, so first let pending and running jobs of those types finish. Do not run older migrations backwards. The newer schema is compatible with older code.

## 6. Backup and recovery

PostgreSQL holds only the app's own records: validation snapshots, jobs, job items, and the local audit trail. FusionAuth stays the source of truth for users and must be backed up separately, following FusionAuth's guidance.

- Back up: `pg_dump -Fc -d "$DATABASE_URL" -f famp-$(date +%F).dump`, daily or before each upgrade. Keep the dumps for at least as long as `RETENTION_DAYS` if the audit trail must survive a database loss.
- Restore:
  1. Stop the worker.
  2. Run `pg_restore --clean --if-exists -d "$DATABASE_URL" famp-<date>.dump`.
  3. Run `npm run db:migrate`.
  4. Start the worker.
- After a restore, any items in pending or running state are processed again. This is safe, because every operation rechecks FusionAuth first:
  - Register skips a user who is already registered.
  - Update sets the final roles.
  - Delete treats a missing user as done.
  - Import recognises a user it created earlier by the job ID stored in `user.data.managementImportJobId`.
  - Deactivate fails for a user that no longer exists, and that failure is visible in the job.

## 7. Retention and personal data

The worker purges once an hour, and logs a line only when it removes something. It deletes:

- finished jobs (completed, partial, or failed) older than `RETENTION_DAYS`, with their items and validation snapshots;
- audit events older than `RETENTION_DAYS`;
- unconfirmed validation snapshots one day after they expire (snapshots expire 15 minutes after creation).

Pending and running jobs are never purged. Stored personal data is limited to:

- user IDs, emails, and display labels;
- for imports, the spreadsheet row values (email, names, roles).

No passwords or tokens are stored.

## 8. Operations

**Logs.** Both containers log to stdout and stderr. Log lines include:

- start-up messages;
- `Worker cycle failed` (database or network trouble; the worker retries after 3 seconds);
- `Retention purge removed …` and `Retention purge failed`;
- request errors from server routes, such as `Could not load tenant users` and `Import validation failed`.

FusionAuth error messages carry the status, code, and message, never the request headers or the API key. Ship the logs to your normal log store, and alert on repeated `Worker cycle failed` lines.

**Stuck jobs.** A job stays pending while no worker is running. Check that the worker container is up and that its logs show no errors.

**Failed items.** Open the job and choose **Retry failed items**. Only failed items run again. Retry is limited to the operator who confirmed the job.

**Operator access.**
- Grant access by registering the operator to the management application.
- Revoke access by deleting that registration or deactivating the user. The next request is refused, and queued items for that operator fail with "Operator is no longer registered to the management application".
- Sessions last at most one hour.

**Limits.**

| What | Limit |
| --- | --- |
| Users per bulk job | 100 |
| Import rows | 500 |
| Import file | 1 MB |
| Unzipped import workbook | 20 MB, 100 entries |
| Validation snapshot lifetime | 15 minutes |
| Worker concurrency | 3 items per worker, with 2-minute leases |
| FusionAuth write timeout | 20 seconds |

## 9. Secret rotation

| Secret | Steps | Effect |
| --- | --- | --- |
| `FUSIONAUTH_API_KEY` | 1. Create a new key with the same permissions (§2). 2. Update the variable. 3. Restart web and worker. 4. Delete the old key. | None, if steps run in order. |
| `FUSIONAUTH_CLIENT_SECRET` | 1. Regenerate the secret in the management application. 2. Update the variable. 3. Restart the web container. | Sign-ins fail until the restart. Existing sessions continue. |
| `SESSION_SECRET` | 1. Generate a new value. 2. Update the variable. 3. Restart the web container. | Every operator is signed out, and open pages need a reload. |
| `DATABASE_URL` password | 1. Add the new password in PostgreSQL. 2. Update the variable. 3. Restart web and worker. 4. Remove the old password. | None. |

Rotate a secret right away if it may have leaked, and at least yearly.

## 10. Release checks on a disposable instance

Run these checks on a FusionAuth instance or tenants that hold only test data. Record the date, the FusionAuth version, and each result in §8 Stage 5 of the spec.

- [ ] `npm run preflight` passes, and the FusionAuth version is recorded.
- [ ] A user who is not registered to the management application is sent to Access denied.
- [ ] Deregistering an operator while they are signed in blocks their next page load, and their queued job items fail with the operator message.
- [ ] Deactivating an operator has the same effect.
- [ ] A session older than one hour, or a deleted session cookie, returns the operator to sign-in.
- [ ] Sign-out ends the FusionAuth session: the next sign-in asks for credentials.
- [ ] Partial failure, then retry:
  1. Stop FusionAuth (or block the worker's network) while a 3+ user job runs.
  2. Restore it.
  3. Retry the failed items, and confirm that successful items did not run again.
- [ ] Changing the tenant parameter to a tenant other than the job's cannot read or retry that job.
- [ ] Register, update roles, and unregister on 2+ users each.
- [ ] Import with an application and roles. Import again with the same file: every row is skipped.
- [ ] An import with one invalid row cannot be confirmed.
- [ ] Bulk deactivate, then bulk permanent delete. Delete requires the typed count. Your own account is rejected.
- [ ] The results CSV opens in a spreadsheet, with row numbers for imports.
- [ ] `/api/health` returns 503 when PostgreSQL is stopped.
- [ ] Back up the database, restore it to a scratch database, and run `npm run db:check` against it.
