"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { confirmRegistrationSelectionAction } from "@/app/registration-actions";
import type { BulkUserPage, BulkUserRow } from "@/lib/bulk-users";
import { dateTime } from "@/lib/view";

type Operation = "register" | "update" | "unregister";
type RegistrationStatus = "registered" | "unregistered";
type Filters = { identity: string; role: string };
type Props = {
  tenantId: string;
  tenantName: string;
  applicationId: string;
  applicationName: string;
  roles: string[];
  initialUnregisteredPage: BulkUserPage;
  initialRegisteredPage: BulkUserPage;
  canManage: boolean;
};

type GroupProps = Omit<Props, "initialUnregisteredPage" | "initialRegisteredPage"> & {
  status: RegistrationStatus;
  initialPage: BulkUserPage;
};

export function BulkRegistrationTable({ tenantId, tenantName, applicationId, applicationName, roles, initialUnregisteredPage, initialRegisteredPage, canManage }: Props) {
  return <>
    <RegistrationGroup tenantId={tenantId} tenantName={tenantName} applicationId={applicationId} applicationName={applicationName} roles={roles} status="unregistered" initialPage={initialUnregisteredPage} canManage={canManage} />
    <RegistrationGroup tenantId={tenantId} tenantName={tenantName} applicationId={applicationId} applicationName={applicationName} roles={roles} status="registered" initialPage={initialRegisteredPage} canManage={canManage} />
  </>;
}

function RegistrationGroup({ tenantId, tenantName, applicationId, applicationName, roles, status, initialPage, canManage }: GroupProps) {
  const [page, setPage] = useState(initialPage);
  const [filters, setFilters] = useState<Filters>({ identity: "", role: "" });
  const [draftIdentity, setDraftIdentity] = useState("");
  const [draftRole, setDraftRole] = useState("");
  const [cursor, setCursor] = useState<string | undefined>();
  const [previous, setPrevious] = useState<(string | undefined)[]>([]);
  const [selected, setSelected] = useState<Record<string, BulkUserRow>>({});
  const [operation, setOperation] = useState<Operation>(status === "unregistered" ? "register" : "update");
  const [targetRoles, setTargetRoles] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const requestNumber = useRef(0);
  const selectPageRef = useRef<HTMLInputElement>(null);
  const confirmedRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const approvedRef = useRef(false);
  const submissionStarted = useRef(false);
  const selectedRows = Object.values(selected);
  const allPageSelected = page.rows.length > 0 && page.rows.every((row) => Boolean(selected[row.id]));
  const somePageSelected = page.rows.some((row) => Boolean(selected[row.id]));
  const canSubmit = selectedRows.length > 0 && !loading && !submitting;
  const hasNext = Boolean(page.nextResults) && (page.total >= 10000 || (previous.length + 1) * 25 < page.total);

  useEffect(() => {
    if (selectPageRef.current) selectPageRef.current.indeterminate = somePageSelected && !allPageSelected;
  }, [somePageSelected, allPageSelected]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (confirmOpen && !dialog.open) dialog.showModal();
    if (!confirmOpen && dialog.open) dialog.close();
  }, [confirmOpen]);

  const urlFor = (nextFilters: Filters, nextCursor?: string, selectAll = false) => {
    const params = new URLSearchParams({ tenant: tenantId, application: applicationId, status });
    if (nextFilters.identity) params.set("q", nextFilters.identity);
    if (nextFilters.role) params.set("role", nextFilters.role);
    if (nextCursor) params.set("cursor", nextCursor);
    if (selectAll) params.set("selection", "all");
    return `/api/bulk-users?${params}`;
  };

  async function loadPage(nextFilters: Filters, nextCursor: string | undefined, nextPrevious: (string | undefined)[]) {
    const request = ++requestNumber.current;
    setLoading(true);
    setMessage(null);
    try {
      const response = await fetch(urlFor(nextFilters, nextCursor), { cache: "no-store" });
      const data = await response.json() as BulkUserPage & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not load users");
      if (request !== requestNumber.current) return;
      setPage(data);
      setFilters(nextFilters);
      setCursor(nextCursor);
      setPrevious(nextPrevious);
    } catch (error) {
      if (request === requestNumber.current) setMessage(error instanceof Error ? error.message : "Could not load users");
    } finally {
      if (request === requestNumber.current) setLoading(false);
    }
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextFilters: Filters = {
      identity: draftIdentity.trim().slice(0, 100),
      role: status === "registered" ? draftRole : "",
    };
    setSelected({});
    void loadPage(nextFilters, undefined, []);
  }

  function toggleRow(row: BulkUserRow) {
    if (!selected[row.id] && selectedRows.length >= 100) {
      setMessage("A job can contain at most 100 users.");
      return;
    }
    setSelected((current) => {
      const next = { ...current };
      if (next[row.id]) delete next[row.id];
      else next[row.id] = row;
      return next;
    });
  }

  function togglePage() {
    const missing = page.rows.filter((row) => !selected[row.id]);
    if (!allPageSelected && selectedRows.length + missing.length > 100) {
      setMessage("A job can contain at most 100 users.");
      return;
    }
    setSelected((current) => {
      const next = { ...current };
      if (allPageSelected) page.rows.forEach((row) => { delete next[row.id]; });
      else missing.forEach((row) => { next[row.id] = row; });
      return next;
    });
  }

  async function selectAllMatching() {
    setLoading(true);
    setMessage(null);
    try {
      const response = await fetch(urlFor(filters, undefined, true), { cache: "no-store" });
      const data = await response.json() as { rows?: BulkUserRow[]; error?: string };
      if (!response.ok || !data.rows) throw new Error(data.error ?? "Could not select matching users");
      setSelected(Object.fromEntries(data.rows.map((row) => [row.id, row])));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not select matching users");
    } finally {
      setLoading(false);
    }
  }

  function confirmBulkAction(event: FormEvent<HTMLFormElement>) {
    if (!canSubmit || !approvedRef.current) {
      event.preventDefault();
      if (canSubmit) setConfirmOpen(true);
      return;
    }
    approvedRef.current = false;
  }

  function submitConfirmed() {
    if (!canSubmit || submissionStarted.current || !formRef.current || !confirmedRef.current) return;
    submissionStarted.current = true;
    confirmedRef.current.value = "yes";
    approvedRef.current = true;
    formRef.current.requestSubmit();
    setSubmitting(true);
  }

  return <>
    <section className={`panel ${status === "registered" ? "section-gap" : ""}`}>
      <div className="panel-heading"><div><h2>{status === "unregistered" ? "Unregistered users" : "Registered users"}</h2>
        <p>{status === "unregistered" ? "Tenant users without a registration to this application." : "Tenant users registered to this application."}</p></div></div>
      <form className="filter-bar" onSubmit={applyFilters}>
        <label className="search-field"><span>Search user</span><input type="search" value={draftIdentity} maxLength={100}
          onChange={(event) => setDraftIdentity(event.target.value)} placeholder="Email, username, or name" /></label>
        {status === "registered" && <label className="role-field"><span>Role</span><select value={draftRole}
          onChange={(event) => setDraftRole(event.target.value)}><option value="">All roles</option>
          {roles.map((role) => <option key={role} value={role}>{role}</option>)}</select></label>}
        <button type="submit" disabled={loading}>Apply filters</button>
      </form>
      {message && <p className="form-error bulk-message" role="alert">{message}</p>}
      {canManage && <div className="bulk-selection-bar"><strong>{selectedRows.length} selected</strong>
        <span>{page.total >= 10000 ? "10,000+" : page.total} matching users</span>
        {page.total > page.rows.length && page.total <= 100 && <button type="button" onClick={() => void selectAllMatching()} disabled={loading}>Select all {page.total} matching</button>}
        {page.total > 100 && <span>To select all matching users, narrow the filters to 100 or fewer.</span>}
        {selectedRows.length > 0 && <button type="button" onClick={() => setSelected({})}>Clear selection</button>}
      </div>}
      {page.rows.length ? <div className="table-wrap bounded-list"><table className="bulk-table"><thead><tr>
        {canManage && <th className="select-column"><input ref={selectPageRef} type="checkbox" aria-label="Select all users on this page" checked={allPageSelected} onChange={togglePage} disabled={loading} /></th>}
        <th>User</th><th>UUID</th>{status === "registered" && <th>Role</th>}<th>Status</th>{status === "registered" && <th>Last login</th>}
      </tr></thead><tbody>{page.rows.map((row) => <tr key={row.id}>
        {canManage && <td className="select-column"><input type="checkbox" aria-label={`Select ${row.label}`} checked={Boolean(selected[row.id])} onChange={() => toggleRow(row)} disabled={loading || (!selected[row.id] && selectedRows.length >= 100)} /></td>}
        <td><Link className="table-link" href={`/users/${row.id}?tenant=${tenantId}&fromApp=${applicationId}`}>{row.label}</Link>
          {row.email && row.email !== row.label && <span className="cell-sub">{row.email}</span>}</td>
        <td className="uuid-cell">{row.id}</td>
        {status === "registered" && <td>{row.roles.length ? row.roles.join(", ") : "—"}</td>}
        <td><span className={row.active ? "status" : "status inactive"}>{row.active ? "Active" : "Inactive"}</span></td>
        {status === "registered" && <td>{dateTime(row.lastLoginInstant)}</td>}
      </tr>)}</tbody></table></div> : <p className="empty">No tenant users match these filters.</p>}
      <div className="pagination"><span>{loading ? "Loading users…" : `${page.rows.length} users on this page`}</span><div>
        {previous.length > 0 && <button type="button" disabled={loading} onClick={() => void loadPage(filters, previous.at(-1), previous.slice(0, -1))}>← Previous</button>}
        {hasNext && <button type="button" disabled={loading} onClick={() => void loadPage(filters, page.nextResults, [...previous, cursor])}>Next →</button>}
      </div></div>
      {canManage && <form ref={formRef} action={confirmRegistrationSelectionAction} className="bulk-action-toolbar" onSubmit={confirmBulkAction}>
        <input type="hidden" name="tenantId" value={tenantId} />
        <input type="hidden" name="applicationId" value={applicationId} />
        <input type="hidden" name="userIds" value={selectedRows.map((row) => row.id).join("\n")} />
        <input ref={confirmedRef} type="hidden" name="confirmed" defaultValue="" />
        <span className="bulk-toolbar-label">With selected:</span>
        {status === "unregistered" ? <><input type="hidden" name="operation" value="register" /><strong className="bulk-operation-name">Register</strong></>
          : <label className="bulk-operation-select"><select aria-label="Bulk action" name="operation" value={operation} onChange={(event) => setOperation(event.target.value as Operation)}>
            <option value="update">Update roles (replace)</option>
            <option value="unregister">Delete registration</option>
          </select></label>}
        {operation !== "unregister" && (roles.length ? <details className="bulk-role-picker">
          <summary>Roles: {targetRoles.length ? targetRoles.length === 1 ? targetRoles[0] : `${targetRoles.length} selected` : "None"}</summary>
          <div className="bulk-role-menu"><strong>Target direct roles</strong>
            {roles.map((role) => <label key={role}><input type="checkbox" name="roles" value={role}
              checked={targetRoles.includes(role)} onChange={(event) => setTargetRoles((current) => event.target.checked ? [...current, role] : current.filter((item) => item !== role))} />{role}</label>)}
            <small>{operation === "update" ? "None clears current roles." : "None registers without roles."}</small>
          </div>
        </details> : <span className="bulk-toolbar-note">No application roles</span>)}
        <button className="bulk-action-button" type="submit" disabled={!canSubmit}>Apply ({selectedRows.length})</button>
        {operation === "unregister" && <small className="bulk-toolbar-note">Removes only this application registration.</small>}
      </form>}
      {canManage && <dialog ref={dialogRef} className="bulk-confirm-dialog" aria-labelledby={`bulk-confirm-${status}-${applicationId}`}
        onCancel={(event) => { event.preventDefault(); setConfirmOpen(false); }}>
        <h3 id={`bulk-confirm-${status}-${applicationId}`}>Confirm {operation === "register" ? "registration" : operation === "update" ? "role update" : "registration deletion"}</h3>
        <p>{selectedRows.length} selected user{selectedRows.length === 1 ? "" : "s"} in {applicationName} ({tenantName}).</p>
        {operation === "unregister" ? <p>User accounts and other application registrations remain.</p>
          : <p>Target direct roles: <strong>{targetRoles.join(", ") || "None"}</strong>
            {operation === "update" && ". This replaces each selected registration's current direct roles."}</p>}
        <div className="bulk-confirm-list"><ul>{selectedRows.map((row) => <li key={row.id}>
          <strong>{row.label}</strong><span>{row.id}</span></li>)}</ul></div>
        <div className="bulk-confirm-actions"><button type="button" onClick={() => setConfirmOpen(false)}>Cancel</button>
          <button className="bulk-action-button" type="button" disabled={!canSubmit} onClick={submitConfirmed}>{submitting ? "Queueing..." : "Confirm and queue job"}</button></div>
      </dialog>}
    </section>
  </>;
}
