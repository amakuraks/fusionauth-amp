"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { ChevronDown } from "lucide-react";
import { confirmRegistrationSelectionAction } from "@/app/registration-actions";
import { EmptyState, ErrorAlert, Pagination, SectionCard, StatusBadge } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
  const confirmedRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const approvedRef = useRef(false);
  const submissionStarted = useRef(false);
  const selectedRows = Object.values(selected);
  const allPageSelected = page.rows.length > 0 && page.rows.every((row) => Boolean(selected[row.id]));
  const somePageSelected = page.rows.some((row) => Boolean(selected[row.id]));
  const canSubmit = selectedRows.length > 0 && !loading && !submitting;
  const hasNext = Boolean(page.nextResults) && (page.total >= 10000 || (previous.length + 1) * 25 < page.total);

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

  const operationLabel = operation === "register" ? "registration" : operation === "update" ? "role update" : "registration deletion";

  return <SectionCard className={status === "registered" ? "mt-6" : undefined}
    title={status === "unregistered" ? "Unregistered users" : "Registered users"}
    description={status === "unregistered" ? "Tenant users without a registration to this application." : "Tenant users registered to this application."}
    action={<form className="flex flex-col gap-2 sm:flex-row" role="search" onSubmit={applyFilters}>
      <Input type="search" aria-label="Search user" className="min-w-0 sm:flex-1 lg:w-56" value={draftIdentity} maxLength={100}
        onChange={(event) => setDraftIdentity(event.target.value)} placeholder="Email, username, or name" />
      {status === "registered" && <NativeSelect aria-label="Role" className="w-full sm:w-40" value={draftRole} onChange={(event) => setDraftRole(event.target.value)}>
        <NativeSelectOption value="">All roles</NativeSelectOption>
        {roles.map((role) => <NativeSelectOption key={role} value={role}>{role}</NativeSelectOption>)}
      </NativeSelect>}
      <Button type="submit" disabled={loading}>Apply filters</Button>
    </form>}>
    {message && <ErrorAlert className="mx-4 mt-4 w-auto">{message}</ErrorAlert>}
    {canManage && <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
      <strong className="font-semibold text-foreground">{selectedRows.length} selected</strong>
      <span>{page.total >= 10000 ? "10,000+" : page.total} matching users</span>
      {page.total > page.rows.length && page.total <= 100 && <Button type="button" variant="link" size="sm" className="h-auto p-0 text-foreground underline" onClick={() => void selectAllMatching()} disabled={loading}>Select all {page.total} matching</Button>}
      {page.total > 100 && <span>To select all matching users, narrow the filters to 100 or fewer.</span>}
      {selectedRows.length > 0 && <Button type="button" variant="link" size="sm" className="h-auto p-0 text-foreground underline" onClick={() => setSelected({})}>Clear selection</Button>}
    </div>}
    {page.rows.length ? <Table containerClassName="max-h-[360px] overflow-y-auto">
      <TableHeader className="sticky top-0 z-10 bg-card"><TableRow>
        {canManage && <TableHead className="w-10"><Checkbox aria-label="Select all users on this page" disabled={loading}
          checked={allPageSelected ? true : somePageSelected ? "indeterminate" : false} onCheckedChange={togglePage} /></TableHead>}
        <TableHead>User</TableHead><TableHead>UUID</TableHead>{status === "registered" && <TableHead>Role</TableHead>}
        <TableHead>Status</TableHead>{status === "registered" && <TableHead>Last login</TableHead>}
      </TableRow></TableHeader>
      <TableBody>{page.rows.map((row) => <TableRow key={row.id} data-state={selected[row.id] ? "selected" : undefined}>
        {canManage && <TableCell><Checkbox aria-label={`Select ${row.label}`} checked={Boolean(selected[row.id])} onCheckedChange={() => toggleRow(row)}
          disabled={loading || (!selected[row.id] && selectedRows.length >= 100)} /></TableCell>}
        <TableCell><Link className="font-medium underline-offset-4 hover:underline" href={`/users/${row.id}?tenant=${tenantId}&fromApp=${applicationId}`}>{row.label}</Link>
          {row.email && row.email !== row.label && <div className="text-xs text-muted-foreground">{row.email}</div>}</TableCell>
        <TableCell className="font-mono text-xs text-muted-foreground">{row.id}</TableCell>
        {status === "registered" && <TableCell className="min-w-32 whitespace-normal">{row.roles.length ? row.roles.join(", ") : "—"}</TableCell>}
        <TableCell><StatusBadge active={row.active} /></TableCell>
        {status === "registered" && <TableCell>{dateTime(row.lastLoginInstant)}</TableCell>}
      </TableRow>)}</TableBody>
    </Table> : <EmptyState>No tenant users match these filters.</EmptyState>}
    <Pagination summary={loading ? <span className="inline-flex items-center gap-2"><Spinner />Loading users…</span> : `${page.rows.length} users on this page`}>
      {previous.length > 0 && <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void loadPage(filters, previous.at(-1), previous.slice(0, -1))}>Previous</Button>}
      {hasNext && <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void loadPage(filters, page.nextResults, [...previous, cursor])}>Next</Button>}
    </Pagination>
    {canManage && <form ref={formRef} action={confirmRegistrationSelectionAction} onSubmit={confirmBulkAction}
      className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-3 text-sm">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="applicationId" value={applicationId} />
      <input type="hidden" name="userIds" value={selectedRows.map((row) => row.id).join("\n")} />
      <input ref={confirmedRef} type="hidden" name="confirmed" defaultValue="" />
      {/* The role picker renders in a portal, outside this form, so roles are submitted here. */}
      {operation !== "unregister" && targetRoles.map((role) => <input key={role} type="hidden" name="roles" value={role} />)}
      <span className="font-medium text-muted-foreground">With selected:</span>
      {status === "unregistered" ? <><input type="hidden" name="operation" value="register" /><strong className="font-medium">Register</strong></>
        : <NativeSelect size="sm" aria-label="Bulk action" name="operation" value={operation} onChange={(event) => setOperation(event.target.value as Operation)}>
          <NativeSelectOption value="update">Update roles (replace)</NativeSelectOption>
          <NativeSelectOption value="unregister">Delete registration</NativeSelectOption>
        </NativeSelect>}
      {operation !== "unregister" && (roles.length ? <Popover>
        <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" className="max-w-52">
          <span className="truncate">Roles: {targetRoles.length ? targetRoles.length === 1 ? targetRoles[0] : `${targetRoles.length} selected` : "None"}</span><ChevronDown />
        </Button></PopoverTrigger>
        <PopoverContent align="start" className="grid max-h-72 w-60 gap-3 overflow-y-auto">
          <strong className="text-sm font-semibold">Target direct roles</strong>
          {roles.map((role) => <label key={role} className="flex items-center gap-2 text-sm">
            <Checkbox checked={targetRoles.includes(role)}
              onCheckedChange={(checked) => setTargetRoles((current) => checked === true ? [...current, role] : current.filter((item) => item !== role))} />{role}</label>)}
          <small className="text-xs text-muted-foreground">{operation === "update" ? "None clears current roles." : "None registers without roles."}</small>
        </PopoverContent>
      </Popover> : <span className="text-xs text-muted-foreground">No application roles</span>)}
      <Button type="submit" size="sm" variant={operation === "unregister" ? "destructive" : "default"} disabled={!canSubmit}>Apply ({selectedRows.length})</Button>
      {operation === "unregister" && <small className="text-xs text-muted-foreground">Removes only this application registration.</small>}
    </form>}
    {canManage && <Dialog open={confirmOpen} onOpenChange={(open) => { if (!submitting) setConfirmOpen(open); }}>
      <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Confirm {operationLabel}</DialogTitle>
          <DialogDescription>{selectedRows.length} selected user{selectedRows.length === 1 ? "" : "s"} in {applicationName} ({tenantName}).</DialogDescription>
        </DialogHeader>
        {operation === "unregister" ? <p className="text-sm text-muted-foreground">User accounts and other application registrations remain.</p>
          : <p className="text-sm text-muted-foreground">Target direct roles: <strong className="text-foreground">{targetRoles.join(", ") || "None"}</strong>
            {operation === "update" && ". This replaces each selected registration's current direct roles."}</p>}
        <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border">{selectedRows.map((row) => <li key={row.id} className="grid gap-0.5 px-3 py-2">
          <strong className="text-sm font-medium break-words">{row.label}</strong>
          <span className="font-mono text-xs break-all text-muted-foreground">{row.id}</span></li>)}</ul>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={submitting} onClick={() => setConfirmOpen(false)}>Cancel</Button>
          <Button type="button" variant={operation === "unregister" ? "destructive" : "default"} disabled={!canSubmit} onClick={submitConfirmed}>
            {submitting && <Spinner />}{submitting ? "Queueing..." : "Confirm and queue job"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </SectionCard>;
}
