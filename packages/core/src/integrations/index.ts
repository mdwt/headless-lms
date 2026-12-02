// integrations context — public surface. Re-export only what other contexts may use.
export { IntegrationsServiceImpl } from './service.js';
export { integrationsQueryAccess } from './queries.js';
export type { IntegrationsQueries } from './queries.js';
export { integrationEvents } from './events.js';
export { createIntegrationsRegistry } from './registry.js';
export { zodConfig, zodSecrets, zodAction } from './zod.js';
export {
  ActionInputError,
  ActionInvocationError,
  AlreadyConnectedError,
  UnknownIntegrationError,
  InvalidConfigError,
} from './model.js';
export type {
  IntegrationsService,
  ConnectionsRepository,
  Integration,
  IntegrationsRegistry,
  AvailableIntegration,
  Action,
  ActionContext,
  Validation,
} from './ports.js';
export type { Connection, ConnectInput, ConfigureInput } from './model.js';
export type { ConnectionCreated, ConnectionUpdated, ConnectionRemoved } from './events.js';
