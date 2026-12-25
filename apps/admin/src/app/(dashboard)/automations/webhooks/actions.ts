"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Automations } from "@headless-lms/sdk";

import { refusable, refusableValue, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import type { AutomationRun, Webhook } from "@/lib/api/types";

export interface SaveWebhookInput {
  url: string;
  events: string[];
  description?: string;
}

function revalidateWebhooks(id?: string): void {
  revalidatePath("/automations/webhooks");
  if (id) revalidatePath(`/automations/webhooks/${id}`, "layout");
}

export async function createWebhookAction(input: SaveWebhookInput): Promise<Webhook | Refusal> {
  return refusableValue(async () => {
    const { secret: _secret, ...webhook } = await Automations.createWebhook(
      input,
      await authHeaders(),
    );
    revalidateWebhooks();
    return webhook;
  });
}

export async function updateWebhookAction(
  id: string,
  patch: Partial<SaveWebhookInput> & { enabled?: boolean },
): Promise<Webhook | Refusal> {
  return refusableValue(async () => {
    const webhook = await Automations.updateWebhook(
      { webhookId: id, ...patch },
      await authHeaders(),
    );
    revalidateWebhooks(id);
    return webhook;
  });
}

export async function deleteWebhookAction(id: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Automations.deleteWebhook({ webhookId: id }, await authHeaders());
    revalidateWebhooks();
  });
}

export async function deleteWebhookAndRedirectAction(id: string): Promise<Refusal | null> {
  const refusal = await refusable(async () => {
    await Automations.deleteWebhook({ webhookId: id }, await authHeaders());
  });
  if (refusal) return refusal;
  revalidateWebhooks();
  redirect("/automations/webhooks");
}

export async function revealWebhookSecretAction(id: string): Promise<string | Refusal> {
  return refusableValue(async () => {
    const { secret } = await Automations.getWebhookSecret({ webhookId: id }, await authHeaders());
    return secret;
  });
}

export async function rotateWebhookSecretAction(id: string): Promise<string | Refusal> {
  return refusableValue(async () => {
    const { secret } = await Automations.rotateWebhookSecret(
      { webhookId: id },
      await authHeaders(),
    );
    return secret;
  });
}

export async function resendDeliveryAction(
  id: string,
  runId: string,
): Promise<AutomationRun | Refusal> {
  return refusableValue(async () => {
    const run = await Automations.rerunAutomationRun({ runId }, await authHeaders());
    revalidatePath(`/automations/webhooks/${id}/deliveries`);
    return run;
  });
}
