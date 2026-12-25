import type { DomainEvent } from './shared.js';
import type { AutomationAction, AutomationActionResult } from './schemas/automations.js';

export type {
  Automation,
  AutomationAction,
  AutomationActionResult,
  AutomationDetail,
  AutomationKind,
  AutomationListItem,
  AutomationRun,
  AutomationRunDetail,
  AutomationRunEvent,
  AutomationRunListItem,
  AutomationRunSort,
  AutomationRunsQuery,
  AutomationRunStatus,
  AutomationSort,
  AutomationsQuery,
  AutomationTrigger,
  AvailableAction,
  AvailableActions,
  AvailableTriggers,
  CreateAutomationInput,
  CreatedWebhook,
  CreateWebhookInput,
  DeliverWebhookInput,
  UpdateAutomationInput,
  UpdateWebhookInput,
  WebhookDetail,
  WebhookListItem,
  WebhookSecret,
  WebhookSort,
  WebhooksQuery,
} from './schemas/automations.js';

export interface AutomationDispatch {
  runId: string;
  orgId: string;
  automationId: string;
  actions: AutomationAction[];
  event: DomainEvent;
}

export interface DeliveryDispatch {
  orgId: string;
  deliveryId: string;
}

export interface ScheduledAutomation {
  orgId: string;
  automationId: string;
  cron: string;
}

export interface AutomationExecutor {
  runAction(d: AutomationDispatch, index: number): Promise<AutomationActionResult>;
  finalize(d: AutomationDispatch, results: AutomationActionResult[]): Promise<void>;
  listSchedules?(): Promise<ScheduledAutomation[]>;
  fireSchedule?(orgId: string, automationId: string, firedAt: Date): Promise<void>;
}

export interface DeliveryExecutor {
  runDelivery(d: DeliveryDispatch, lastAttempt: boolean): Promise<void>;
}

export interface EngineCallback {
  headers: Record<string, string | undefined>;
  rawBody: Buffer;
}

export interface EngineCallbackReply {
  status: number;
  body: AsyncIterable<string>;
}

export interface AutomationEngine {
  register(executor: AutomationExecutor): void;
  registerDeliveries(executor: DeliveryExecutor): void;
  dispatch(d: AutomationDispatch): Promise<void>;
  deliver(d: DeliveryDispatch): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  syncSchedules?(): Promise<void>;
  handleCallback?(callback: EngineCallback): Promise<EngineCallbackReply>;
}

export interface WebhookRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface WebhookResponse {
  status: number;
}

export interface WebhookSender {
  send(request: WebhookRequest): Promise<WebhookResponse>;
}
