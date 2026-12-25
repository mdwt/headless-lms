import { z } from 'zod';
import {
  AutomationDetail,
  AvailableAction,
  AvailableTriggers,
  AutomationIdParam,
  WebhookIdParam,
  AutomationsPage,
  AutomationsQuery,
  AutomationRunDetail,
  AutomationRunParams,
  AutomationRunsPage,
  AutomationRunsQuery,
  CreateAutomationBody,
  UpdateAutomationBody,
  UpdateWebhookBody,
  WebhookDetail,
  WebhooksPage,
  WebhooksQuery,
} from '../../schemas/index.js';
import { defineTool, noInput, type Tool } from '../tool.js';

export const automationTools: Tool[] = [
  defineTool({
    name: 'list_automation_triggers',
    title: 'List workflow triggers',
    description:
      'Every event a workflow or webhook can react to, each with its type, label, category, description and the sendEmail templates a workflow on it can send, in catalog order. A workflow can also run on a schedule: trigger, which is not listed. Needs automations:read.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: noInput,
    output: AvailableTriggers,
    call: (_input, { container, caller }) => container.automations.availableTriggers(caller.actor),
  }),
  defineTool({
    name: 'list_automation_actions',
    title: 'List workflow actions',
    description:
      'Every action a workflow step can use, the built-in ones first and then those of each integration the deployment supports, each with its type, a one-line description, the JSON Schema of its input and its source. A step that names an integration action runs only while the organization has an active connection to it. Needs automations:read.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: noInput,
    output: z.object({ actions: z.array(AvailableAction) }),
    call: async (_input, { container, caller }) => ({
      actions: await container.automations.availableActions(caller.actor),
    }),
  }),
  defineTool({
    name: 'list_automations',
    title: 'List workflows',
    description:
      'Page through the workflows of the organization, each with its triggers, ordered actions, filter and enabled state. Search the name, description, triggers and action types; filter by enabled and by trigger; sort by name, trigger, steps, createdAt or updatedAt, with - in front for descending; newest first by default. Webhooks are not in this list; use list_webhooks. Needs automations:read.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: AutomationsQuery,
    output: AutomationsPage,
    call: (input, { container, caller }) =>
      container.queries.automations.listAutomations(input, caller.actor),
  }),
  defineTool({
    name: 'get_automation',
    title: 'Get workflow',
    description:
      'One workflow by its id, in the shape of a list_automations row: its triggers, ordered actions, filter and enabled state. A webhook id is not found; use get_webhook. Needs automations:read.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: AutomationIdParam,
    output: AutomationDetail,
    call: ({ automationId }, { container, caller }) =>
      container.queries.automations.getAutomation(automationId, caller.actor),
  }),
  defineTool({
    name: 'list_webhooks',
    title: 'List webhooks',
    description:
      'Page through the webhooks of the organization, each with its URL, subscribed events, description and enabled state. Search the URL, description and events; filter by enabled and by event; sort by url, events, createdAt or updatedAt, with - in front for descending; newest first by default. Signing secrets are not included. Needs automations:read.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: WebhooksQuery,
    output: WebhooksPage,
    call: (input, { container, caller }) =>
      container.queries.automations.listWebhooks(input, caller.actor),
  }),
  defineTool({
    name: 'get_webhook',
    title: 'Get webhook',
    description:
      'One webhook by its id, in the shape of a list_webhooks row. The signing secret is not included. Needs automations:read.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: WebhookIdParam,
    output: WebhookDetail,
    call: ({ webhookId }, { container, caller }) =>
      container.queries.automations.getWebhook(webhookId, caller.actor),
  }),
  defineTool({
    name: 'list_automation_runs',
    title: 'List workflow runs and webhook deliveries',
    description:
      'Page through the runs of one workflow or the deliveries of one webhook, latest start first, each with its status, every action result and the trigger event as a webhook would receive it. Filter by status (running, completed or failed). Sort by startedAt, finishedAt or status, with - in front for descending. The runs of a deleted workflow or webhook stay listed. Not found when the organization has neither the automation nor any run of it. Runs of an event you may not read are left out; each event needs the permission a webhook on it needs, such as people:read for organization and identity events or access:read for entitlement events. Needs automations:read.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: AutomationRunsQuery.extend(AutomationIdParam.shape),
    output: AutomationRunsPage,
    call: ({ automationId, ...query }, { container, caller }) =>
      container.queries.automations.listAutomationRuns(automationId, query, caller.actor),
  }),
  defineTool({
    name: 'get_automation_run',
    title: 'Get workflow run or webhook delivery',
    description:
      'One run of a workflow or delivery of a webhook by its run id, in the shape of a list_automation_runs row. Not found when the run does not exist or you may not read its event. Needs automations:read.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: AutomationRunParams,
    output: AutomationRunDetail,
    call: ({ runId }, { container, caller }) =>
      container.queries.automations.getAutomationRun(runId, caller.actor),
  }),
  defineTool({
    name: 'create_automation',
    title: 'Create workflow',
    description:
      'Create a workflow from triggers and ordered actions. Needs automations:write. Use list_automation_triggers and list_automation_actions for valid values. Each event trigger needs the read permission a webhook on it needs. A sendEmail template must be one that can be sent for every trigger of the workflow; otherwise the call fails. Returns the workflow as get_automation reads it.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateAutomationBody,
    output: AutomationDetail,
    call: async (input, { container, caller }) => {
      const { id } = await container.automations.create(input, caller.actor);
      return container.queries.automations.getAutomation(id, caller.actor);
    },
  }),
  defineTool({
    name: 'update_automation',
    title: 'Update workflow',
    description:
      'Change a workflow name, description, triggers, actions or filter, or turn it on and off with enabled. Needs automations:write. Fields left out stay as they are. A sendEmail template must be one that can be sent for every trigger the workflow ends up with; otherwise the call fails. Returns the workflow as get_automation reads it afterwards.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateAutomationBody.extend(AutomationIdParam.shape),
    output: AutomationDetail,
    call: async ({ automationId, ...patch }, { container, caller }) => {
      await container.automations.update(automationId, patch, caller.actor);
      return container.queries.automations.getAutomation(automationId, caller.actor);
    },
  }),
  defineTool({
    name: 'rerun_automation_run',
    title: 'Re-run workflow or webhook run',
    description:
      "Run a finished workflow or webhook run again with its original trigger event, using the automation's current actions. Emails and webhook deliveries are sent again. The new outcome replaces the run's previous one. A run still in progress can't be re-run. Needs automations:write and the read permission of the run's event. Returns the run as get_automation_run reads it afterwards.",
    kind: 'write',
    idempotent: false,
    openWorld: true,
    input: AutomationRunParams,
    output: AutomationRunDetail,
    call: async ({ runId }, { container, caller }) => {
      await container.automations.rerun(runId, caller.actor);
      return container.queries.automations.getAutomationRun(runId, caller.actor);
    },
  }),
  defineTool({
    name: 'delete_automation',
    title: 'Delete workflow',
    description: 'Permanently delete a workflow. Its runs stay readable. Needs automations:delete.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: AutomationIdParam,
    call: ({ automationId }, { container, caller }) =>
      container.automations.delete(automationId, caller.actor),
  }),
  defineTool({
    name: 'update_webhook',
    title: 'Update webhook',
    description:
      'Change a webhook URL, events or description, or turn it on and off with enabled. Needs automations:write. Fields left out stay as they are. Returns the webhook as get_webhook reads it afterwards.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateWebhookBody.extend(WebhookIdParam.shape),
    output: WebhookDetail,
    call: async ({ webhookId, ...patch }, { container, caller }) => {
      await container.automations.updateWebhook(webhookId, patch, caller.actor);
      return container.queries.automations.getWebhook(webhookId, caller.actor);
    },
  }),
  defineTool({
    name: 'delete_webhook',
    title: 'Delete webhook',
    description:
      'Permanently delete a webhook and its signing secret. Its delivery history is kept. Needs automations:delete.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: WebhookIdParam,
    call: ({ webhookId }, { container, caller }) =>
      container.automations.deleteWebhook(webhookId, caller.actor),
  }),
];
