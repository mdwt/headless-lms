// HTTP routes for integrations (an org's connections to external services).
// Credentials are write-only: accepted on connect/reconnect, never present in a
// response, not even the reference to them.
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ActionInvocationResult,
  AvailableIntegrationsList,
  ConfigureRequest,
  ConnectRequest,
  ConnectionActionParams,
  ConnectionDetail,
  ConnectionIdParam,
  ConnectionsList,
  InvokeActionRequest,
  ReconnectRequest,
  refusals,
} from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

export async function integrationsRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const integrations = container.integrations;
  const queries = container.queries.integrations;
  const tags = ['Integrations'];

  r.route({
    method: 'GET',
    url: '/api/integrations/available',
    schema: {
      operationId: 'listAvailableIntegrations',
      tags,
      summary: 'List the integrations this deployment supports',
      description: `Requires \`integrations:read\`; 403 without it. Returns every integration this deployment supports, whether or not the organization has connected it, each with the JSON Schemas of its config and its secrets, and its actions with the JSON Schemas of their input and output. Not paged and takes no filter.`,
      response: { 200: AvailableIntegrationsList, ...refusals(403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return integrations.available(actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/integrations',
    schema: {
      operationId: 'listConnections',
      tags,
      summary: "List the organization's integration connections",
      description:
        'Requires `integrations:read`; 403 without it. Returns every connection of the organization with its integration, configuration and active flag, ordered by integration id. The list is not paged and takes no filter. Neither the secrets nor a reference to them are returned.',
      response: { 200: ConnectionsList, ...refusals(403) },
    },
    handler: async (req) => queries.listConnections(await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/integrations',
    schema: {
      operationId: 'connectIntegration',
      tags,
      summary: 'Connect an integration',
      description:
        'Requires `integrations:write`; 403 without it. Creates an active connection to the integration, stores its secrets encrypted and emits `integration.connection.created`. Returns the connection as `getConnection` reads it; the secrets are never returned. 400 when the body is invalid, the integration is unknown, the config does not fit the config schema of the integration or the external service refuses the secrets (Slack checks the bot token). 409 when the organization already has a connection to it.',
      body: ConnectRequest,
      response: { 201: ConnectionDetail, ...refusals(400, 403, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const { id } = await integrations.connect(req.body, actor);
      return reply.code(201).send(await queries.getConnection(id, actor));
    },
  });

  r.route({
    method: 'GET',
    url: '/api/integrations/:integrationId',
    schema: {
      operationId: 'getConnection',
      tags,
      summary: 'Get a connection',
      description:
        'Requires `integrations:read`; 403 without it. Returns one connection in the shape of a row of the connection list. Neither the secrets nor a reference to them are returned. 404 when the organization has no connection with that id.',
      params: ConnectionIdParam,
      response: { 200: ConnectionDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getConnection(req.params.integrationId, await resolveActor(container, req)),
  });

  r.route({
    method: 'PATCH',
    url: '/api/integrations/:integrationId',
    schema: {
      operationId: 'configureConnection',
      tags,
      summary: "Change a connection's configuration or active flag",
      description:
        'Requires `integrations:write`; 403 without it. Changes only the fields sent and emits `integration.connection.updated`. Returns the connection as `getConnection` reads it afterwards. 400 when the body is invalid or the config does not fit the config schema of the integration. 404 when the organization has no connection with that id.',
      params: ConnectionIdParam,
      body: ConfigureRequest,
      response: { 200: ConnectionDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await integrations.configure(req.params.integrationId, req.body, actor);
      return queries.getConnection(req.params.integrationId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/integrations/:integrationId/reconnect',
    schema: {
      operationId: 'reconnectIntegration',
      tags,
      summary: "Replace a connection's secrets",
      description:
        'Requires `integrations:write`; 403 without it. Replaces the stored secrets with the ones sent and emits `integration.connection.updated`. Returns the connection as `getConnection` reads it afterwards; the secrets are never returned. 400 when the body is invalid or the external service refuses the secrets, which leaves the stored ones in place. 404 when the organization has no connection with that id.',
      params: ConnectionIdParam,
      body: ReconnectRequest,
      response: { 200: ConnectionDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await integrations.reconnect(req.params.integrationId, req.body.secrets, actor);
      return queries.getConnection(req.params.integrationId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/integrations/:integrationId/actions/:actionId',
    schema: {
      operationId: 'invokeConnectionAction',
      tags,
      summary: "Invoke one of a connection's actions",
      description: `Requires \`integrations:write\`; 403 without it. Runs the action, such as a listing that feeds a picker, with \`input\` checked against its input schema, using the stored secrets and configuration of the connection. Returns what the action resolved with as \`output\`. 400 when the input does not fit the action's input schema, naming the fields; 404 when the connection or action does not exist; 409 when the connection is inactive; 502 \`action_failed\` when the integration's service fails or answers unexpectedly.`,
      params: ConnectionActionParams,
      body: InvokeActionRequest,
      response: { 200: ActionInvocationResult, ...refusals(400, 403, 404, 409, 502) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const output = await integrations.invoke(
        req.params.integrationId,
        req.params.actionId,
        req.body.input ?? {},
        actor,
      );
      return { output };
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/integrations/:integrationId',
    schema: {
      operationId: 'disconnectIntegration',
      tags,
      summary: 'Disconnect an integration',
      description: `Requires \`integrations:delete\`; 403 without it. Deletes the connection, destroys its stored secrets and emits \`integration.connection.removed\`; workflow steps that use its actions stop running until the integration is connected again. 404 when the organization has no connection with that id.`,
      params: ConnectionIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await integrations.disconnect(req.params.integrationId, actor);
      return reply.code(204).send();
    },
  });
}
