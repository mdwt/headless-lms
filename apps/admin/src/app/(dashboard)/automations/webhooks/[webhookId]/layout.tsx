import type { ReactNode } from "react";

import { requirePermission } from "@/lib/auth/server-permissions";
import { foundById } from "@/lib/api/found";
import { serverApi } from "@/lib/api/server";

import { WebhookHeader } from "./_components/webhook-header";

export default async function WebhookLayout({
  params,
  children,
}: {
  params: Promise<{ webhookId: string }>;
  children: ReactNode;
}) {
  const { webhookId } = await params;

  await requirePermission("automations:read");

  const webhook = await foundById(serverApi.getWebhook(webhookId));

  return (
    <div className="flex flex-col gap-8">
      <WebhookHeader webhook={webhook} />
      {children}
    </div>
  );
}
