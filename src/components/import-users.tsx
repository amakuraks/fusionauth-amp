"use client";

import { useRef, useState, type FormEvent } from "react";
import { Download, Upload } from "lucide-react";
import { confirmImportAction } from "@/app/job-actions";
import { ErrorAlert, SectionCard } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Application = { id: string; name: string; roles: string[] };
type ResultRow = { rowNumber: number; email: string; roles: string[]; state: "ready" | "skipped" | "invalid"; reason?: string };
type Validation = { previewId: string; applicationId: string; rows: ResultRow[] };

const stateLabels = { ready: "Create", skipped: "Skip", invalid: "Error" } as const;

export function ImportUsers({ tenantId, tenantName, applications }: { tenantId: string; tenantName: string; applications: Application[] }) {
  const [applicationId, setApplicationId] = useState("");
  const [validating, setValidating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [validation, setValidation] = useState<Validation | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const counts = { ready: 0, skipped: 0, invalid: 0 };
  validation?.rows.forEach((row) => { counts[row.state] += 1; });
  const application = applications.find((app) => app.id === validation?.applicationId);
  const canConfirm = Boolean(validation) && counts.invalid === 0 && counts.ready > 0 && !submitting;

  async function validate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setValidating(true);
    setMessage(null);
    setValidation(null);
    try {
      const response = await fetch("/api/import", { method: "POST", body: form });
      const data = await response.json() as { previewId?: string; rows?: ResultRow[]; error?: string };
      if (!response.ok || !data.previewId || !data.rows) throw new Error(data.error ?? "Could not validate the spreadsheet");
      setValidation({ previewId: data.previewId, applicationId: String(form.get("applicationId") ?? ""), rows: data.rows });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not validate the spreadsheet");
    } finally {
      setValidating(false);
    }
  }

  return <div className="grid gap-6">
    <SectionCard title="1. Upload the spreadsheet" description="Nothing changes in FusionAuth until you confirm the validated rows."
      action={<Button asChild variant="outline"><a href="/api/import/template" download><Download />Download template</a></Button>}>
      <form className="grid gap-4 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end" onSubmit={validate}>
        <input type="hidden" name="tenantId" value={tenantId} />
        <label className="grid gap-1.5 text-sm font-medium">Application (optional)
          <NativeSelect name="applicationId" className="w-full" value={applicationId} onChange={(event) => { setApplicationId(event.target.value); setValidation(null); }}>
            <NativeSelectOption value="">No registration</NativeSelectOption>
            {applications.map((app) => <NativeSelectOption key={app.id} value={app.id}>{app.name}</NativeSelectOption>)}
          </NativeSelect>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">Workbook (.xlsx, up to 1 MB)
          <Input type="file" name="file" required accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={() => setValidation(null)} />
        </label>
        <Button type="submit" disabled={validating}>{validating ? <Spinner /> : <Upload />}{validating ? "Validating…" : "Validate"}</Button>
        <p className="text-xs text-muted-foreground md:col-span-3">
          {applicationId
            ? `New users are registered to ${applications.find((app) => app.id === applicationId)?.name} with the roles in the roles column. Valid roles: ${applications.find((app) => app.id === applicationId)?.roles.join(", ") || "none"}.`
            : "Without an application, the roles column must be empty."}
          {" "}Each account gets a random password nobody sees; users set their own through Forgot password.
        </p>
      </form>
      {message && <ErrorAlert className="mx-4 mb-4 w-auto">{message}</ErrorAlert>}
    </SectionCard>

    {validation && <SectionCard title="2. Review and confirm" description={`${validation.rows.length} rows read. Row numbers match the spreadsheet.`}
      action={<div className="flex flex-wrap items-center gap-2">
        <Badge>{counts.ready} to create</Badge>
        <Badge variant="secondary">{counts.skipped} to skip</Badge>
        <Badge variant={counts.invalid ? "destructive" : "outline"}>{counts.invalid} errors</Badge>
        <Button type="button" disabled={!canConfirm} onClick={() => setConfirmOpen(true)}>Confirm import</Button>
      </div>}>
      {counts.invalid > 0 && <ErrorAlert className="mx-4 mt-4 w-auto">Fix the rows marked Error in the spreadsheet and upload it again. Nothing is imported while any row has an error.</ErrorAlert>}
      <Table containerClassName="max-h-[480px] overflow-y-auto">
        <TableHeader className="sticky top-0 z-10 bg-card"><TableRow><TableHead>Row</TableHead><TableHead>Email</TableHead><TableHead>Roles</TableHead><TableHead>Outcome</TableHead><TableHead>Reason</TableHead></TableRow></TableHeader>
        <TableBody>{validation.rows.map((row) => <TableRow key={row.rowNumber}>
          <TableCell className="font-mono text-xs">{row.rowNumber}</TableCell>
          <TableCell className="font-medium">{row.email || "—"}</TableCell>
          <TableCell className="whitespace-normal">{row.roles.join(", ") || "—"}</TableCell>
          <TableCell><Badge variant={row.state === "ready" ? "default" : row.state === "skipped" ? "secondary" : "destructive"}>{stateLabels[row.state]}</Badge></TableCell>
          <TableCell className="min-w-48 whitespace-normal text-muted-foreground">{row.reason ?? "—"}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </SectionCard>}

    <form ref={formRef} action={confirmImportAction} className="hidden">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="previewId" value={validation?.previewId ?? ""} />
    </form>
    <Dialog open={confirmOpen} onOpenChange={(open) => { if (!submitting) setConfirmOpen(open); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Confirm import</DialogTitle>
          <DialogDescription>Create {counts.ready} new user{counts.ready === 1 ? "" : "s"} in {tenantName}{application ? ` and register them to ${application.name}` : ""}.</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{counts.skipped} row{counts.skipped === 1 ? "" : "s"} with an existing email will be skipped. The validation expires 15 minutes after upload.</p>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={submitting} onClick={() => setConfirmOpen(false)}>Cancel</Button>
          <Button type="button" disabled={!canConfirm} onClick={() => { setSubmitting(true); formRef.current?.requestSubmit(); }}>
            {submitting && <Spinner />}{submitting ? "Queueing..." : `Create ${counts.ready} user${counts.ready === 1 ? "" : "s"}`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
