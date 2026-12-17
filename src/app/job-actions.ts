"use server";

import { redirect } from "next/navigation";
import { getAccess } from "@/lib/auth";
import { loadWorkspace } from "@/lib/workspace";
import {
  confirmPreview, createLifecyclePreview, createPreview, parseTargetIds, retryFailedItems,
  type LifecycleOperation, type RegistrationOperation,
} from "@/lib/jobs";

function textValue(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

function errorText(error: unknown): string {
  if (!(error instanceof Error)) return "Operation failed. Please try again.";
  const safeMessages = [
    "Select 1 to 100 users", "Selected users contain an invalid ID",
    "Application does not belong to this tenant",
    "One or more roles do not belong to this application", "Unregister does not accept roles",
    "Selected users changed. Refresh the application and try again.",
    "No changes are ready to execute", "Job is not ready for retry",
    "No failed items to retry",
    "Choose a valid operation",
    "Confirm the bulk action before submitting",
    "Selected users changed. Refresh and try again.",
    "You cannot target your own account",
    "FusionAuth's dry run did not match the selected users. Refresh and try again.",
    "Type the number of selected users to confirm permanent deletion",
    "Fix the invalid rows and upload the spreadsheet again.",
    "Preview is missing, expired, or already confirmed",
  ];
  // FusionAuth's own error codes and messages are safe to show operators.
  if (error.message.startsWith("FusionAuth")) return error.message;
  return safeMessages.includes(error.message) ? error.message : "Operation failed. Please try again.";
}

/** Confirms a selection from a bulk user table: registration changes on an application, or deactivate/delete on tenant users. */
export async function confirmBulkSelectionAction(formData: FormData): Promise<void> {
  const tenantId = textValue(formData.get("tenantId"));
  const applicationId = textValue(formData.get("applicationId"));
  const operation = textValue(formData.get("operation"));
  const lifecycle = operation === "deactivate" || operation === "delete";
  const returnUrl = lifecycle
    ? `/users?tenant=${encodeURIComponent(tenantId)}`
    : `/applications/${encodeURIComponent(applicationId)}?tenant=${encodeURIComponent(tenantId)}`;
  const workspace = await loadWorkspace(tenantId);
  if (!workspace.selected) redirect("/");
  let jobId: string;
  try {
    if (textValue(formData.get("confirmed")) !== "yes") throw new Error("Confirm the bulk action before submitting");
    if (!["register", "update", "unregister", "deactivate", "delete"].includes(operation)) throw new Error("Choose a valid operation");
    const userIds = parseTargetIds(textValue(formData.get("userIds")));
    let previewId: string;
    if (lifecycle) {
      // Permanent deletion is irreversible: the operator must type the exact target count.
      if (operation === "delete" && textValue(formData.get("confirmCount")).trim() !== String(userIds.length)) {
        throw new Error("Type the number of selected users to confirm permanent deletion");
      }
      previewId = await createLifecyclePreview({ operatorId: workspace.operator.id, tenantId: workspace.selected.id,
        operation: operation as LifecycleOperation, userIds });
    } else {
      const roles = formData.getAll("roles").filter((value): value is string => typeof value === "string");
      previewId = await createPreview({ operatorId: workspace.operator.id, tenantId: workspace.selected.id, applicationId,
        operation: operation as RegistrationOperation, roles, userIds });
    }
    jobId = await confirmPreview(previewId, workspace.operator.id, workspace.operator.email, workspace.selected.id);
  } catch (error) {
    redirect(`${returnUrl}&error=${encodeURIComponent(errorText(error))}`);
  }
  redirect(`/jobs/${jobId}?tenant=${workspace.selected.id}`);
}

/** Queues an import whose spreadsheet was validated by POST /api/import. */
export async function confirmImportAction(formData: FormData): Promise<void> {
  const tenantId = textValue(formData.get("tenantId"));
  const previewId = textValue(formData.get("previewId"));
  const workspace = await loadWorkspace(tenantId);
  if (!workspace.selected) redirect("/");
  let jobId: string;
  try {
    jobId = await confirmPreview(previewId, workspace.operator.id, workspace.operator.email, workspace.selected.id);
  } catch (error) {
    redirect(`/users/import?tenant=${encodeURIComponent(tenantId)}&error=${encodeURIComponent(errorText(error))}`);
  }
  redirect(`/jobs/${jobId}?tenant=${workspace.selected.id}`);
}

export async function retryRegistrationJobAction(formData: FormData): Promise<void> {
  const jobId = textValue(formData.get("jobId"));
  const tenantId = textValue(formData.get("tenantId"));
  const access = await getAccess();
  if (access.status === "unauthenticated") redirect("/auth/login");
  if (access.status === "forbidden") redirect("/access-denied");
  try {
    await retryFailedItems(jobId, access.operator.id);
  } catch (error) {
    redirect(`/jobs/${encodeURIComponent(jobId)}?tenant=${encodeURIComponent(tenantId)}&error=${encodeURIComponent(errorText(error))}`);
  }
  redirect(`/jobs/${encodeURIComponent(jobId)}?tenant=${encodeURIComponent(tenantId)}`);
}
