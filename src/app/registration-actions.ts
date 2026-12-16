"use server";

import { redirect } from "next/navigation";
import { getAccess } from "@/lib/auth";
import { loadWorkspace } from "@/lib/workspace";
import { createPreview, confirmPreview, parseTargetIds, retryFailedItems, type RegistrationOperation } from "@/lib/registration-jobs";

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
  ];
  return safeMessages.includes(error.message) ? error.message : "Operation failed. Please try again.";
}

export async function confirmRegistrationSelectionAction(formData: FormData): Promise<void> {
  const tenantId = textValue(formData.get("tenantId"));
  const applicationId = textValue(formData.get("applicationId"));
  const operation = textValue(formData.get("operation"));
  const returnUrl = `/applications/${encodeURIComponent(applicationId)}?tenant=${encodeURIComponent(tenantId)}`;
  const workspace = await loadWorkspace(tenantId);
  if (!workspace.selected) redirect("/");
  let jobId: string;
  try {
    if (textValue(formData.get("confirmed")) !== "yes") throw new Error("Confirm the bulk action before submitting");
    if (!["register", "update", "unregister"].includes(operation)) throw new Error("Choose a valid operation");
    const userIds = parseTargetIds(textValue(formData.get("userIds")));
    const roles = formData.getAll("roles").filter((value): value is string => typeof value === "string");
    const previewId = await createPreview({
      operatorId: workspace.operator.id,
      tenantId: workspace.selected.id,
      applicationId,
      operation: operation as RegistrationOperation,
      roles,
      userIds,
    });
    jobId = await confirmPreview(previewId, workspace.operator.id, workspace.operator.email);
  } catch (error) {
    redirect(`${returnUrl}&error=${encodeURIComponent(errorText(error))}`);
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
