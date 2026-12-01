// automations context — service implementation (inbound port) and the
// AutomationExecutor the engine drives.
//
// `handle` is subscribed to all events on the EventBus: it matches an event
// against enabled automations for its trigger, opens one run per match, and
// hands it to the injected AutomationEngine, which calls back into
// `runAction`/`finalize`.
import { assertGrantsAllowed, assertReadsEvents } from './event-permissions.js';
import { catalogActions, catalogTriggers, DELIVER_WEBHOOK_ACTION } from './catalog.js';
import { SCHEDULE_FIRED } from './run-event.js';
import {
  executeAction,
  sendableTemplates,
  sendEmailRefusal,
  type ActionOutcome,
} from './actions.js';
import { generateWebhookSecret } from './webhook-signing.js';
import type { CommunityMailReads, GrantWriter } from './community-mail.js';
import { cronSupported } from './schedule.js';
import {
  ActionFailedError,
  AutomationKindMismatchError,
  InvalidTriggerError,
  ReservedActionError,
  type Automation,
  type AutomationAction,
  type AutomationActionResult,
  type AutomationRun,
  type DeliverWebhookInput,
  type WebhookSecret,
} from './model.js';
import type {
  AvailableActions,
  AvailableTriggers,
  CreateAutomationInput,
  CreateWebhookInput,
  UpdateAutomationInput,
  UpdateWebhookInput,
} from './types.js';
import type {
  AutomationDispatch,
  AutomationEngine,
  AutomationExecutor,
  AutomationsRepository,
  AutomationsService,
  AutomationsUnitOfWork,
  CreatedWebhookSecret,
  WebhookSender,
} from './ports.js';
import type { CredentialStore, DomainEvent, Logger } from '../shared/ports.js';
import type { JsonValue, ScheduledAutomation } from '../types/index.js';
import { deliverWebhookInputSchema } from '../types/schemas/index.js';
import { ConflictError, InvalidInputError, NotFoundError } from '../shared/errors.js';
import { noopLogger } from '../shared/logger.js';
import type { Mailer, MailerLookups } from '../shared/mailer.js';
import type { IntegrationsService } from '../integrations/index.js';
import type { Actor } from '../shared/actor.js';
import { automationEvents } from './events.js';

/** True only when `input` sets `enabled` and nothing else — emits automation.enabled|disabled instead of automation.updated. */
function isEnabledOnlyUpdate<T extends { enabled?: boolean }>(
  input: T,
): input is T & { enabled: boolean } {
  if (input.enabled === undefined) {
    return false;
  }
  const { enabled: _enabled, ...rest } = input;
  return Object.values(rest).every((v) => v === undefined);
}

function floorMinute(at: Date): number {
  const copy = new Date(at);
  copy.setUTCSeconds(0, 0);
  return copy.getTime();
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function filterMatches(filter: Record<string, JsonValue> | null, data: unknown): boolean {
  if (filter == null) {
    return true;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return false;
  }
  const record = data as Record<string, unknown>;
  return Object.entries(filter).every(([key, expected]) => {
    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      return false;
    }
    return JSON.stringify(record[key]) === JSON.stringify(expected);
  });
}

function assertAuthorableTriggers(triggers: string[]): void {
  for (const trigger of triggers) {
    if (trigger.startsWith('automation.')) {
      throw new InvalidTriggerError(trigger);
    }
    if (trigger.startsWith('schedule:') && !cronSupported(trigger.slice('schedule:'.length))) {
      throw new InvalidTriggerError(trigger, 'schedule');
    }
  }
}

function assertCatalogTriggers(triggers: string[], schedules: boolean): void {
  assertAuthorableTriggers(triggers);
  const known = new Set(catalogTriggers().map((t) => t.type));
  for (const trigger of triggers) {
    if (!(schedules && trigger.startsWith('schedule:')) && !known.has(trigger)) {
      throw new InvalidTriggerError(trigger, 'unknown');
    }
  }
}

function eventTriggers(triggers: readonly string[]): string[] {
  return triggers.filter((trigger) => !trigger.startsWith('schedule:'));
}

const REMOVED_ACTIONS = new Set([
  'notify',
  'publishDuePosts',
  'expireDueGrants',
  'sendDigest',
  'removeUnattachedUploads',
]);

function assertAuthorableActions(actions: AutomationAction[]): void {
  for (const action of actions) {
    if (action.type === DELIVER_WEBHOOK_ACTION) {
      throw new ReservedActionError(action.type);
    }
    if (REMOVED_ACTIONS.has(action.type)) {
      throw new InvalidInputError(`The action "${action.type}" is no longer available`);
    }
  }
}

function assertEmailsDerivable(triggers: readonly string[], actions: AutomationAction[]): void {
  for (const action of actions) {
    if (action.type !== 'sendEmail') {
      continue;
    }
    for (const trigger of triggers) {
      const refusal = sendEmailRefusal(
        action.input['template'],
        trigger.startsWith('schedule:') ? SCHEDULE_FIRED : trigger,
      );
      if (refusal !== undefined) {
        throw new InvalidInputError(refusal);
      }
    }
  }
}

function webhookTarget(automation: Automation): DeliverWebhookInput {
  return deliverWebhookInputSchema.parse(automation.actions[0]?.input);
}

function updateEvent(orgId: string, input: { enabled?: boolean }, updated: Automation) {
  if (isEnabledOnlyUpdate(input)) {
    return input.enabled
      ? automationEvents.automationEnabled.make({ orgId, data: updated })
      : automationEvents.automationDisabled.make({ orgId, data: updated });
  }
  return automationEvents.automationUpdated.make({ orgId, data: updated });
}

export type AutomationsServiceParams = {
  /** Read-only access (list/get/available) — runs outside any transaction. */
  repo: AutomationsRepository;
  /** Atomic write scope: tx-bound repos + credential store + outbox appender. */
  uow: AutomationsUnitOfWork;
  engine: AutomationEngine;
  mailer: Pick<Mailer, 'send'>;
  lookups: MailerLookups;
  integrations: Pick<IntegrationsService, 'available'>;
  systemActor: (orgId: string) => Actor;
  credentials: CredentialStore;
  webhooks: WebhookSender;
  mail: Omit<CommunityMailReads, 'recentMessageRecipients'>;
  grants: GrantWriter;
  logger?: Logger;
};

export class AutomationsServiceImpl implements AutomationsService, AutomationExecutor {
  private readonly repo: AutomationsRepository;
  private readonly uow: AutomationsUnitOfWork;
  private readonly engine: AutomationEngine;
  private readonly mailer: Pick<Mailer, 'send'>;
  private readonly lookups: MailerLookups;
  private readonly integrations: Pick<IntegrationsService, 'available'>;
  private readonly systemActor: (orgId: string) => Actor;
  private readonly credentials: CredentialStore;
  private readonly webhooks: WebhookSender;
  private readonly mail: CommunityMailReads;
  private readonly grants: GrantWriter;
  private readonly logger: Logger;

  constructor(params: AutomationsServiceParams) {
    this.repo = params.repo;
    this.uow = params.uow;
    this.engine = params.engine;
    this.mailer = params.mailer;
    this.lookups = params.lookups;
    this.integrations = params.integrations;
    this.systemActor = params.systemActor;
    this.credentials = params.credentials;
    this.webhooks = params.webhooks;
    this.mail = {
      ...params.mail,
      recentMessageRecipients: (orgId, automationId, chatId, since) =>
        this.repo.recentRecipients(orgId, automationId, chatId, since),
    };
    this.grants = params.grants;
    this.logger = params.logger ?? noopLogger;
  }

  async handle(event: DomainEvent): Promise<void> {
    // automation.* events are this service's own output — matching one as a trigger would self-loop.
    if (event.type.startsWith('automation.')) {
      return;
    }
    const automations = await this.safeListByTrigger(event);
    for (const automation of automations) {
      const matches = filterMatches(automation.filter, event.data);
      if (!automation.enabled || !matches) {
        if (automation.enabled && !matches) {
          this.logger.debug('automation filter skipped', {
            orgId: event.orgId,
            automationId: automation.id,
            trigger: event.type,
          });
        }
        continue;
      }
      await this.dispatchOne(automation, event);
    }
  }

  private async reconcileSchedules(orgId: string): Promise<void> {
    try {
      await this.engine.syncSchedules?.();
    } catch (err) {
      this.logger.error('automation schedules not reconciled', { orgId, err });
    }
  }

  private async safeListByTrigger(event: DomainEvent): Promise<Automation[]> {
    try {
      return await this.repo.listByTrigger(event.orgId, event.type);
    } catch (err) {
      this.logger.error('automations: failed to load trigger matches', {
        orgId: event.orgId,
        trigger: event.type,
        err,
      });
      return [];
    }
  }

  private async dispatchOne(automation: Automation, event: DomainEvent): Promise<void> {
    let run: AutomationRun | null = null;
    try {
      run = await this.openRun(automation, event);
      if (!run) {
        // At-least-once redelivery of a trigger event already run for this automation — no-op.
        return;
      }
      await this.engine.dispatch(this.dispatchFor(automation, run, event));
    } catch (err) {
      this.logger.error('automation run failed', {
        orgId: event.orgId,
        automationId: automation.id,
        runId: run?.id,
        trigger: event.type,
        eventId: event.id,
        err,
      });
      if (run) {
        await this.recordFailure(run, err instanceof Error ? err.message : String(err));
      }
    }
  }

  private openRun(automation: Automation, event: DomainEvent): Promise<AutomationRun | null> {
    const now = new Date();
    return this.uow.run(async ({ automations, outbox }) => {
      const inserted = await automations.insertRun(event.orgId, {
        orgId: event.orgId,
        automationId: automation.id,
        trigger: event.type,
        event,
        status: 'running',
        actionResults: [],
        startedAt: now,
        finishedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      if (!inserted) {
        return null;
      }
      await outbox.append([
        automationEvents.runStarted.make({
          orgId: event.orgId,
          data: inserted,
        }),
      ]);
      return inserted;
    });
  }

  private dispatchFor(
    automation: Automation,
    run: AutomationRun,
    event: DomainEvent,
  ): AutomationDispatch {
    return {
      runId: run.id,
      orgId: event.orgId,
      automationId: automation.id,
      actions: automation.actions,
      event,
    };
  }

  /** Best-effort: logs and never rethrows, so an org automation never fails `handle`. */
  private async recordFailure(run: AutomationRun, error: string): Promise<AutomationRun | null> {
    try {
      return await this.uow.run(async ({ automations, outbox }) => {
        const failed = await automations.recordRunOutcome(run.orgId, run.id, {
          status: 'failed',
          actionResults: run.actionResults,
          finishedAt: new Date(),
        });
        if (failed) {
          await outbox.append([
            automationEvents.runFailed.make({
              orgId: run.orgId,
              data: failed,
            }),
          ]);
        }
        return failed;
      });
    } catch (err) {
      this.logger.error('failed to record automation run failure', {
        orgId: run.orgId,
        automationId: run.automationId,
        runId: run.id,
        err,
        originalError: error,
      });
      return null;
    }
  }

  async runAction(d: AutomationDispatch, index: number): Promise<AutomationActionResult> {
    const action = d.actions[index];
    if (!action) {
      throw new Error(`automation ${d.automationId} run ${d.runId}: no action at index ${index}`);
    }
    let outcome: ActionOutcome;
    try {
      outcome = await executeAction(action, d.event, {
        mailer: this.mailer,
        lookups: this.lookups,
        credentials: this.credentials,
        webhooks: this.webhooks,
        mail: this.mail,
        grants: this.grants,
        automationId: d.automationId,
        actionInput: action.input,
        logger: this.logger,
      });
    } catch (err) {
      if (!(err instanceof ActionFailedError && err.logged)) {
        this.logger.error('automation action failed', {
          orgId: d.orgId,
          automationId: d.automationId,
          runId: d.runId,
          trigger: d.event.type,
          index,
          type: action.type,
          err,
        });
      }
      throw err instanceof ActionFailedError ? err : new ActionFailedError();
    }
    const { recipients, failed } = outcome;
    this.logger.info('automation action completed', {
      orgId: d.orgId,
      automationId: d.automationId,
      runId: d.runId,
      type: action.type,
      recipients: recipients.length,
      failed: failed.length,
    });
    return {
      index,
      type: action.type,
      status: 'completed',
      ...(recipients.length > 0 ? { recipients } : {}),
      ...(failed.length > 0
        ? { error: `delivery failed for ${failed.length} recipients: ${failed.join(', ')}` }
        : {}),
    };
  }

  async listSchedules(): Promise<ScheduledAutomation[]> {
    return this.repo.listSchedules();
  }

  async fireSchedule(orgId: string, automationId: string, at: Date): Promise<void> {
    const firedAt = new Date(floorMinute(at));
    const automation = await this.repo.findById(orgId, automationId);
    if (!automation?.enabled || firedAt.getTime() < floorMinute(automation.createdAt)) {
      this.logger.debug('schedule skipped', { orgId, automationId });
      return;
    }
    const event: DomainEvent = {
      type: SCHEDULE_FIRED,
      id: `schedule_${automationId}_${firedAt.toISOString()}`,
      orgId,
      version: 1,
      occurredAt: firedAt.toISOString(),
      data: { automationId, firedAt: firedAt.toISOString() },
    };
    await this.dispatchOne(automation, event);
  }

  async finalize(d: AutomationDispatch, results: AutomationActionResult[]): Promise<void> {
    const status: 'completed' | 'failed' =
      results.length === d.actions.length && results.every((r) => r.status === 'completed')
        ? 'completed'
        : 'failed';
    await this.uow.run(async ({ automations, outbox }) => {
      const run = await automations.recordRunOutcome(d.orgId, d.runId, {
        status,
        actionResults: results,
        finishedAt: new Date(),
      });
      if (!run) {
        return;
      }
      const runEvent =
        status === 'completed'
          ? automationEvents.runCompleted.make({ orgId: d.orgId, data: run })
          : automationEvents.runFailed.make({ orgId: d.orgId, data: run });
      const actionFailedEvents = results
        .filter((r) => r.status === 'failed')
        .map((result) => ({
          ...automationEvents.actionFailed.make({
            orgId: d.orgId,
            data: result,
          }),
        }));
      await outbox.append([runEvent, ...actionFailedEvents]);
    });
    this.logOutcome(d, status, results);
  }

  private logOutcome(
    d: AutomationDispatch,
    status: 'completed' | 'failed',
    results: AutomationActionResult[],
  ): void {
    const run = {
      orgId: d.orgId,
      automationId: d.automationId,
      runId: d.runId,
      trigger: d.event.type,
      eventId: d.event.id,
    };
    if (status === 'failed') {
      const failed = results.find((r) => r.status === 'failed');
      const index = failed?.index ?? results.length;
      this.logger.error('automation run failed', {
        ...run,
        index,
        action: failed?.type ?? d.actions[index]?.type,
        error: failed?.error ?? 'not every action ran',
      });
      return;
    }
    const partial = results.filter((r) => r.error !== undefined);
    if (partial.length > 0) {
      this.logger.warn('automation run completed with failed deliveries', {
        ...run,
        actions: partial.map(({ index, type, error }) => ({ index, type, error })),
      });
    }
  }

  async create(input: CreateAutomationInput, actor: Actor): Promise<Automation> {
    actor.permissions.require('automations:write');
    const orgId = actor.orgId;
    assertCatalogTriggers(input.triggers, true);
    assertAuthorableActions(input.actions);
    assertEmailsDerivable(input.triggers, input.actions);
    assertGrantsAllowed(actor, input.actions);
    assertReadsEvents(actor, eventTriggers(input.triggers));
    const automation = await this.uow.run(async ({ automations, outbox }) => {
      const created = await automations.insert(orgId, {
        ...input,
        triggers: unique(input.triggers),
        kind: 'workflow',
      });
      await outbox.append([automationEvents.automationCreated.make({ orgId, data: created })]);
      return created;
    });
    this.logger.info('automation created', {
      orgId,
      automationId: automation.id,
      actorId: actor.id,
    });
    await this.reconcileSchedules(orgId);
    return automation;
  }

  async update(id: string, input: UpdateAutomationInput, actor: Actor): Promise<Automation> {
    actor.permissions.require('automations:write');
    const orgId = actor.orgId;
    if (input.triggers !== undefined) {
      assertCatalogTriggers(input.triggers, true);
      assertReadsEvents(actor, eventTriggers(input.triggers));
    }
    if (input.actions !== undefined) {
      assertAuthorableActions(input.actions);
      assertGrantsAllowed(actor, input.actions);
    }
    const existing = await this.repo.findById(orgId, id);
    if (!existing) {
      throw new NotFoundError('Automation', id);
    }
    if (existing.kind !== 'workflow') {
      throw new AutomationKindMismatchError(id, existing.kind);
    }
    if (input.triggers !== undefined || input.actions !== undefined) {
      assertEmailsDerivable(input.triggers ?? existing.triggers, input.actions ?? existing.actions);
    }
    const patch =
      input.triggers === undefined ? input : { ...input, triggers: unique(input.triggers) };
    const automation = await this.uow.run(async ({ automations, outbox }) => {
      const updated = await automations.update(orgId, id, patch);
      if (!updated) {
        return null;
      }
      await outbox.append([updateEvent(orgId, input, updated)]);
      return updated;
    });
    if (!automation) {
      throw new NotFoundError('Automation', id);
    }
    this.logger.info('automation updated', { orgId, automationId: id });
    await this.reconcileSchedules(orgId);
    return automation;
  }

  async delete(id: string, actor: Actor): Promise<void> {
    actor.permissions.require('automations:delete');
    const orgId = actor.orgId;
    const existing = await this.repo.findById(orgId, id);
    if (!existing) {
      throw new NotFoundError('Automation', id);
    }
    if (existing.kind !== 'workflow') {
      throw new AutomationKindMismatchError(id, existing.kind);
    }
    const deleted = await this.uow.run(async ({ automations, outbox }) => {
      const removed = await automations.delete(orgId, id);
      if (!removed) {
        return null;
      }
      await outbox.append([automationEvents.automationDeleted.make({ orgId, data: removed })]);
      return removed;
    });
    if (!deleted) {
      throw new NotFoundError('Automation', id);
    }
    this.logger.info('automation deleted', { orgId, automationId: id });
    await this.reconcileSchedules(orgId);
  }

  async rerun(runId: string, actor: Actor): Promise<AutomationRun> {
    actor.permissions.require('automations:write');
    const orgId = actor.orgId;
    const existing = await this.repo.findRunById(orgId, runId);
    if (!existing) {
      throw new NotFoundError('Automation run', runId);
    }
    const automationId = existing.automationId;
    const automation = await this.repo.findById(orgId, automationId);
    if (!automation) {
      throw new NotFoundError('Automation', automationId);
    }
    assertGrantsAllowed(actor, automation.actions);
    assertReadsEvents(actor, [existing.trigger]);
    const run = await this.uow.run(async ({ automations, outbox }) => {
      const restarted = await automations.restartRun(orgId, runId, new Date());
      if (!restarted) {
        return null;
      }
      await outbox.append([automationEvents.runStarted.make({ orgId, data: restarted })]);
      return restarted;
    });
    if (!run) {
      throw new ConflictError(`automation run ${runId} is still running`);
    }
    try {
      await this.engine.dispatch(this.dispatchFor(automation, run, run.event));
    } catch (err) {
      this.logger.error('automation rerun failed', {
        orgId,
        automationId,
        runId: run.id,
        trigger: run.trigger,
        err,
      });
      const failed = await this.recordFailure(
        run,
        err instanceof Error ? err.message : String(err),
      );
      return failed ?? run;
    }
    this.logger.info('automation rerun started', { orgId, automationId, runId: run.id });
    return run;
  }

  async createWebhook(input: CreateWebhookInput, actor: Actor): Promise<CreatedWebhookSecret> {
    actor.permissions.require('automations:write');
    const orgId = actor.orgId;
    const events = unique(input.events);
    assertCatalogTriggers(events, false);
    assertReadsEvents(actor, events);
    const secret = generateWebhookSecret();
    const automation = await this.uow.run(async ({ automations, credentials, outbox }) => {
      const secretRef = await credentials.store(orgId, { secret });
      const created = await automations.insert(orgId, {
        kind: 'webhook',
        name: input.url,
        description: input.description,
        triggers: events,
        actions: [{ type: DELIVER_WEBHOOK_ACTION, input: { url: input.url, secretRef } }],
      });
      await outbox.append([automationEvents.automationCreated.make({ orgId, data: created })]);
      return created;
    });
    this.logger.info('webhook created', { orgId, automationId: automation.id });
    return { id: automation.id, secret };
  }

  async updateWebhook(id: string, input: UpdateWebhookInput, actor: Actor): Promise<void> {
    actor.permissions.require('automations:write');
    const orgId = actor.orgId;
    const existing = await this.requireWebhook(orgId, id);
    const events = input.events === undefined ? undefined : unique(input.events);
    if (events) {
      assertCatalogTriggers(events, false);
      assertReadsEvents(actor, events);
    }
    const { secretRef } = webhookTarget(existing);
    const patch: UpdateAutomationInput = {
      name: input.url,
      description: input.description,
      triggers: events,
      actions:
        input.url === undefined
          ? undefined
          : [{ type: DELIVER_WEBHOOK_ACTION, input: { url: input.url, secretRef } }],
      enabled: input.enabled,
    };
    const updated = await this.uow.run(async ({ automations, outbox }) => {
      const row = await automations.update(orgId, id, patch);
      if (!row) {
        return null;
      }
      await outbox.append([updateEvent(orgId, input, row)]);
      return row;
    });
    if (!updated) {
      throw new NotFoundError('Webhook', id);
    }
    this.logger.info('webhook updated', { orgId, automationId: id });
  }

  async deleteWebhook(id: string, actor: Actor): Promise<void> {
    actor.permissions.require('automations:delete');
    const orgId = actor.orgId;
    const existing = await this.requireWebhook(orgId, id);
    const { secretRef } = webhookTarget(existing);
    const deleted = await this.uow.run(async ({ automations, credentials, outbox }) => {
      const removed = await automations.delete(orgId, id);
      if (!removed) {
        return null;
      }
      await credentials.destroy(orgId, secretRef);
      await outbox.append([automationEvents.automationDeleted.make({ orgId, data: removed })]);
      return removed;
    });
    if (!deleted) {
      throw new NotFoundError('Webhook', id);
    }
    this.logger.info('webhook deleted', { orgId, automationId: id });
  }

  async revealWebhookSecret(id: string, actor: Actor): Promise<WebhookSecret> {
    actor.permissions.require('automations:write');
    const orgId = actor.orgId;
    const existing = await this.requireWebhook(orgId, id);
    const secrets = await this.credentials.reveal(orgId, webhookTarget(existing).secretRef);
    const secret = secrets?.['secret'];
    if (typeof secret !== 'string') {
      throw new Error(`webhook ${id}: signing secret is missing`);
    }
    return { secret };
  }

  async rotateWebhookSecret(id: string, actor: Actor): Promise<WebhookSecret> {
    actor.permissions.require('automations:write');
    const orgId = actor.orgId;
    const existing = await this.requireWebhook(orgId, id);
    const secret = generateWebhookSecret();
    await this.credentials.update(orgId, webhookTarget(existing).secretRef, { secret });
    this.logger.info('webhook secret rotated', { orgId, automationId: id });
    return { secret };
  }

  private async requireWebhook(orgId: string, id: string): Promise<Automation> {
    const automation = await this.repo.findById(orgId, id);
    if (automation?.kind !== 'webhook') {
      throw new NotFoundError('Webhook', id);
    }
    return automation;
  }

  availableActions(actor: Actor): AvailableActions {
    actor.permissions.require('automations:read');
    return [
      ...catalogActions(),
      ...this.integrations.available(this.systemActor(actor.orgId)).flatMap((integration) =>
        integration.actions.map((action) => ({
          type: `${integration.id}.${action.id}`,
          description: action.description,
          inputSchema: action.inputSchema as Record<string, JsonValue>,
          source: integration.id,
        })),
      ),
    ];
  }

  availableTriggers(actor: Actor): AvailableTriggers {
    actor.permissions.require('automations:read');
    return {
      triggers: catalogTriggers().map((trigger) => ({
        ...trigger,
        emailTemplates: sendableTemplates(trigger.type),
      })),
    };
  }
}
