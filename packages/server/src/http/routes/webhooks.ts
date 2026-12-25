import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  WebhookIdParam,
  CreatedWebhook,
  CreateWebhookBody,
  UpdateWebhookBody,
  WebhookDetail,
  WebhooksPage,
  WebhooksQuery,
  WebhookSecret,
  refusals,
} from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

const DELIVERY_DESCRIPTION =
  "`url` must be a public address: localhost and private network addresses are refused when saved and when delivering. Each subscribed event is POSTed to `url` as the JSON event envelope (`id`, `type`, `version`, `orgId`, `occurredAt`, `data`), signed per the Standard Webhooks spec: `webhook-id` (the event id, stable across retries), `webhook-timestamp` (unix seconds) and `webhook-signature` (`v1,` + base64 HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{body}`, keyed with the base64-decoded part of the `whsec_` secret). Any non-2xx response or timeout is a failed attempt and is retried. Deliveries are the webhook's automation runs: `GET /api/automations/{id}/runs`.";

export async function webhooksRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const automations = container.automations;
  const queries = container.queries.automations;
  const tags = ['Automations'];

  r.route({
    method: 'GET',
    url: '/api/automations/webhooks',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listWebhooks',
      tags,
      summary: "List the organization's webhooks",
      description:
        'Requires `automations:read`; 403 without it. Returns a page of the webhooks of the organization, each with its URL, subscribed events, description and enabled flag. Filters: `search` (URL, description and events), `enabled` and `event`. Sorted by `sort`, newest first when absent. Signing secrets are not included. 400 when a parameter is invalid.',
      querystring: WebhooksQuery,
      response: { 200: WebhooksPage, ...refusals(400, 403) },
    },
    handler: async (req) => queries.listWebhooks(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/automations/webhooks',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createWebhook',
      tags,
      summary: 'Create a webhook',
      description: `Requires \`automations:write\`; 403 without it, and 403 when the caller may not read an event it subscribes to. Creates an enabled webhook with a new signing secret and emits \`automation.created\`. Returns the webhook as \`getWebhook\` reads it, plus \`secret\`, which no other response of the webhook carries. 400 when the body is invalid or an event is reserved or not an event the system emits. ${DELIVERY_DESCRIPTION}`,
      body: CreateWebhookBody,
      response: { 201: CreatedWebhook, ...refusals(400, 403) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const { id, secret } = await automations.createWebhook(req.body, actor);
      return reply.code(201).send({ ...(await queries.getWebhook(id, actor)), secret });
    },
  });

  r.route({
    method: 'GET',
    url: '/api/automations/webhooks/:webhookId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getWebhook',
      tags,
      summary: 'Get a webhook',
      description:
        "Requires `automations:read`; 403 without it. Returns one webhook in the shape of a row of the webhook list. The signing secret is not included. 404 when the organization has no webhook with that id; a workflow's id answers 404 too.",
      params: WebhookIdParam,
      response: { 200: WebhookDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getWebhook(req.params.webhookId, await resolveActor(container, req)),
  });

  r.route({
    method: 'PATCH',
    url: '/api/automations/webhooks/:webhookId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updateWebhook',
      tags,
      summary: "Change a webhook's URL, events, description or enabled flag",
      description:
        'Requires `automations:write`; 403 without it, and 403 when the caller may not read an event it subscribes to. Changes only the fields sent; the signing secret stays. Emits `automation.enabled` or `automation.disabled` when only `enabled` is sent, `automation.updated` otherwise. Returns the webhook as `getWebhook` reads it afterwards. 400 when the body is invalid or an event is reserved or not an event the system emits. 404 when the organization has no webhook with that id.',
      params: WebhookIdParam,
      body: UpdateWebhookBody,
      response: { 200: WebhookDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await automations.updateWebhook(req.params.webhookId, req.body, actor);
      return queries.getWebhook(req.params.webhookId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/automations/webhooks/:webhookId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'deleteWebhook',
      tags,
      summary: 'Delete a webhook and its signing secret',
      description: `Requires \`automations:delete\`; 403 without it. Deletes the webhook and its signing secret and emits \`automation.deleted\`. Its delivery history is kept. 404 when the organization has no webhook with that id; a workflow's id answers 404 too.`,
      params: WebhookIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await automations.deleteWebhook(req.params.webhookId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/automations/webhooks/:webhookId/secret',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getWebhookSecret',
      tags,
      summary: "Reveal a webhook's signing secret",
      description:
        "Requires `automations:write`; 403 without it. Returns the webhook's current signing secret, the key that signs every delivery. Changes nothing. 404 when the organization has no webhook with that id; a workflow's id answers 404 too.",
      params: WebhookIdParam,
      response: { 200: WebhookSecret, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return automations.revealWebhookSecret(req.params.webhookId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/automations/webhooks/:webhookId/secret/rotate',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'rotateWebhookSecret',
      tags,
      summary: "Replace a webhook's signing secret",
      description: `Requires \`automations:write\`; 403 without it. Generates a new signing secret, stores it in place of the old one and returns it; the old secret stops working immediately, so the next delivery is signed with the new one. 404 when the organization has no webhook with that id; a workflow's id answers 404 too.`,
      params: WebhookIdParam,
      response: { 200: WebhookSecret, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return automations.rotateWebhookSecret(req.params.webhookId, actor);
    },
  });
}
