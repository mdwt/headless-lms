// HTTP routes for workflows: rules that match a trigger (a domain event type
// or a schedule) and run an ordered list of actions, plus the run history each
// workflow and webhook accumulates.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  AutomationDetail,
  AutomationIdParam,
  AutomationRunDetail,
  AutomationRunParams,
  AutomationRunsPage,
  AutomationRunsQuery,
  AutomationsPage,
  AutomationsQuery,
  AvailableAction,
  AvailableTriggers,
  CreateAutomationBody,
  UpdateAutomationBody,
  refusals,
} from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

export async function automationsRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const automations = container.automations;
  const queries = container.queries.automations;
  const tags = ['Automations'];

  r.route({
    method: 'GET',
    url: '/api/automations',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listAutomations',
      tags,
      summary: "List the organization's workflows",
      description:
        'Requires `automations:read`; 403 without it. Returns a page of the workflows of the organization, each with its triggers, ordered actions, filter and enabled flag. Filters: `search` (name, description, triggers and action types), `enabled` and `trigger`. Sorted by `sort`, newest first when absent. Webhooks are not in it; they are read at `/api/automations/webhooks`. 400 when a parameter is invalid.',
      querystring: AutomationsQuery,
      response: { 200: AutomationsPage, ...refusals(400, 403) },
    },
    handler: async (req) => queries.listAutomations(req.query, await resolveActor(container, req)),
  });

  // Before `/api/automations/:automationId` — otherwise `:automationId` would swallow these path segments.
  r.route({
    method: 'GET',
    url: '/api/automations/actions',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listAutomationActions',
      tags,
      summary: 'List the actions automations can use',
      description:
        'Requires `automations:read`; 403 without it. Returns every action a workflow step can use: the built-in actions first, then the actions of each integration this deployment supports, whether or not the organization has connected it. Each has its `type`, a one-line description, the JSON Schema of its input and its `source`. A step that names an integration action runs only while the organization has an active connection to it. Not paged and takes no filter.',
      response: { 200: z.array(AvailableAction), ...refusals(403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return automations.availableActions(actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/automations/triggers',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listAutomationTriggers',
      tags,
      summary: 'List the domain events automations can react to',
      description:
        'Requires `automations:read`; 403 without it. Returns every domain event a workflow or webhook can react to: each event that has a public form, with its type, label, category, description and the `sendEmail` templates a workflow on it can send, in catalog order. Events with no public form, such as a member marking a chat read, are not listed. A workflow can also run on a `schedule:` trigger, which is not in this list. Not paged and takes no filter.',
      response: { 200: AvailableTriggers, ...refusals(403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return automations.availableTriggers(actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/automations',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createAutomation',
      tags,
      summary: 'Create a workflow',
      description:
        'Requires `automations:write`; 403 without it, 403 when an action is `grantAccess` and the caller lacks `access:write`, and 403 when the caller lacks the read permission of an event trigger, as for a webhook. Creates an enabled workflow, emits `automation.created` and registers its schedules. Returns the workflow as `getAutomation` reads it. 400 when the body is invalid, a trigger is reserved, not an event the system emits or an unsupported schedule, an action is reserved for webhooks or no longer available, or a `sendEmail` template cannot be sent for one of the triggers.',
      body: CreateAutomationBody,
      response: { 201: AutomationDetail, ...refusals(400, 403) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const { id } = await automations.create(req.body, actor);
      return reply.code(201).send(await queries.getAutomation(id, actor));
    },
  });

  r.route({
    method: 'GET',
    url: '/api/automations/:automationId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getAutomation',
      tags,
      summary: 'Get a workflow',
      description:
        "Requires `automations:read`; 403 without it. Returns one workflow in the shape of a row of the workflow list. 404 when the organization has no workflow with that id; a webhook's id answers 404 too, because a webhook is read at `/api/automations/webhooks/{id}`.",
      params: AutomationIdParam,
      response: { 200: AutomationDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getAutomation(req.params.automationId, await resolveActor(container, req)),
  });

  r.route({
    method: 'PATCH',
    url: '/api/automations/:automationId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updateAutomation',
      tags,
      summary: 'Update a workflow',
      description:
        'Requires `automations:write`; 403 without it, 403 when an action is `grantAccess` and the caller lacks `access:write`, and 403 when the caller lacks the read permission of an event trigger, as for a webhook. Changes only the fields sent and registers its schedules again. Emits `automation.enabled` or `automation.disabled` when only `enabled` is sent, `automation.updated` otherwise. Returns the workflow as `getAutomation` reads it afterwards. 400 when the body is invalid, a trigger is reserved, not an event the system emits or an unsupported schedule, an action is reserved for webhooks or no longer available, or a `sendEmail` template cannot be sent for one of the triggers the workflow ends up with. 404 when the organization has no automation with that id. 409 when the id is a webhook, which changes through the webhook endpoints.',
      params: AutomationIdParam,
      body: UpdateAutomationBody,
      response: { 200: AutomationDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await automations.update(req.params.automationId, req.body, actor);
      return queries.getAutomation(req.params.automationId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/automations/:automationId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'deleteAutomation',
      tags,
      summary: 'Delete a workflow',
      description:
        'Requires `automations:delete`; 403 without it. Deletes the workflow, emits `automation.deleted` and removes its schedules. Its runs stay readable. 404 when the organization has no automation with that id. 409 when the id is a webhook, which is deleted through the webhook endpoints.',
      params: AutomationIdParam,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await automations.delete(req.params.automationId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/automations/:automationId/runs',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listAutomationRuns',
      tags,
      summary: 'List the runs of a workflow or the deliveries of a webhook',
      description:
        'Requires `automations:read`; 403 without it. Returns a page of the runs of one workflow, or of the deliveries of one webhook, each with its status, the result of every action and the event that started it. The event carries the fields a webhook delivery of that event would. Runs of an event the caller may not read are left out: each event needs its read permission, as when creating a webhook (for example `people:read` for `organization.*` and `identity.*` events, `access:read` for `entitlement.*` events, `media:read` for `asset.*` events). `status` keeps runs with that status. `sort` lists the sort keys; the default is latest start first. 404 when the organization has no workflow or webhook with that id. A single run stays readable through `GET /api/automations/runs/{runId}` after its automation is deleted. 400 when a query parameter is invalid.',
      params: AutomationIdParam,
      querystring: AutomationRunsQuery,
      response: { 200: AutomationRunsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) =>
      queries.listAutomationRuns(
        req.params.automationId,
        req.query,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'GET',
    url: '/api/automations/runs/:runId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getAutomationRun',
      tags,
      summary: 'Get a run of a workflow or a delivery of a webhook',
      description:
        "Requires `automations:read`; 403 without it. Returns one run in the shape of a row of the runs list: its status, the result of every action and the event that started it, with the fields a webhook delivery of that event would carry. 404 when the organization has no run with that id, and when the caller lacks the read permission of the run's event (for example `people:read` for `organization.*` and `identity.*` events, `access:read` for `entitlement.*` events, `media:read` for `asset.*` events).",
      params: AutomationRunParams,
      response: { 200: AutomationRunDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getAutomationRun(req.params.runId, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/automations/runs/:runId/rerun',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'rerunAutomationRun',
      tags,
      summary: 'Run a finished run again',
      description:
        "Requires `automations:write`; 403 without it, 403 when an action is `grantAccess` and the caller lacks `access:write`, and 403 when the caller lacks the read permission of the run's event. Puts the run back to running, emits `automation.run.started` and dispatches it with its original event and the automation's current actions; the new outcome replaces the run's previous one. For a webhook this resends the delivery to its current URL. Returns the run as `getAutomationRun` reads it afterwards. 404 when the run or its automation does not exist. 409 when the run is still running.",
      params: AutomationRunParams,
      response: { 200: AutomationRunDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await automations.rerun(req.params.runId, actor);
      return queries.getAutomationRun(req.params.runId, actor);
    },
  });
}
