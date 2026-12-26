import { requirePermission } from "@/lib/auth/server-permissions";
import { foundById } from "@/lib/api/found";
import { serverApi } from "@/lib/api/server";

import { AutomationEditor } from "../_components/automation-editor";

// Editor for an existing automation; catalogs + the automation load in parallel.
export default async function EditAutomationPage({
  params,
}: {
  params: Promise<{ automationId: string }>;
}) {
  const { automationId } = await params;

  const { permissions } = await requirePermission("automations:read");

  const [triggers, actions, automation, connections] = await Promise.all([
    serverApi.automationTriggers(),
    serverApi.automationActions(),
    foundById(serverApi.getAutomation(automationId)),
    permissions.has("integrations:read") ? serverApi.listConnections() : Promise.resolve([]),
  ]);

  return (
    <AutomationEditor
      automation={automation}
      triggers={triggers}
      availableActions={actions}
      connections={connections}
    />
  );
}
