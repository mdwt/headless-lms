"use server";

// Server actions for workflow mutations (list page + editor).

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Automations, Integrations } from "@headless-lms/sdk";

import { refusable, refusableValue, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import type { Automation, AutomationAction, AutomationRun } from "@/lib/api/types";

export interface SaveAutomationInput {
  name: string;
  description?: string;
  triggers: string[];
  actions: AutomationAction[];
}

export async function createAutomationAction(
  input: SaveAutomationInput,
): Promise<Automation | Refusal> {
  return refusableValue(async () => {
    const automation = await Automations.createAutomation(input, await authHeaders());
    revalidatePath("/automations/workflows");
    return automation;
  });
}

export async function updateAutomationAction(
  id: string,
  patch: Partial<SaveAutomationInput> & { enabled?: boolean },
): Promise<Automation | Refusal> {
  return refusableValue(async () => {
    const automation = await Automations.updateAutomation(
      { automationId: id, ...patch },
      await authHeaders(),
    );
    revalidatePath("/automations/workflows");
    revalidatePath(`/automations/workflows/${id}`);
    return automation;
  });
}

export async function deleteAutomationAction(id: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Automations.deleteAutomation({ automationId: id }, await authHeaders());
    revalidatePath("/automations/workflows");
  });
}

export async function deleteAutomationAndRedirectAction(id: string): Promise<Refusal | null> {
  const refusal = await refusable(async () => {
    await Automations.deleteAutomation({ automationId: id }, await authHeaders());
  });
  if (refusal) return refusal;
  revalidatePath("/automations/workflows");
  redirect("/automations/workflows");
}

/** Invoke a connection's listing action (feeds `x-options` pickers in the editor). */
export async function invokeConnectionActionAction(
  connectionId: string,
  actionId: string,
): Promise<unknown | Refusal> {
  return refusableValue(async () => {
    const { output } = await Integrations.invokeConnectionAction(
      { integrationId: connectionId, actionId },
      await authHeaders(),
    );
    return output;
  });
}

export async function rerunWorkflowRunAction(
  automationId: string,
  runId: string,
): Promise<AutomationRun | Refusal> {
  return refusableValue(async () => {
    const run = await Automations.rerunAutomationRun({ runId }, await authHeaders());
    revalidatePath(`/automations/workflows/${automationId}/runs`);
    return run;
  });
}
