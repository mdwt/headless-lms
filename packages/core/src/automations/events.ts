import { z } from 'zod';
import {
  automationActionResultSchema,
  automationRunSchema,
  automationSchema,
  idSchema,
} from '../types/schemas/index.js';
import { defineEvent, type EventOf, type EventOfValues } from '../shared/ports.js';

const notificationsFiled = z
  .object({
    sourceEventId: idSchema,
    notificationIds: z.array(idSchema),
  })
  .strict();

const notificationsRead = z
  .object({
    userId: idSchema,
    notificationId: idSchema.nullable(),
    marked: z.number().int().min(0),
  })
  .strict();

const deliveryUpdated = z
  .object({
    id: idSchema,
    status: z.enum(['pending', 'sent', 'failed']),
    lastError: z.string().nullable(),
  })
  .strict();

export const automationEvents = {
  automationCreated: defineEvent({
    type: 'automation.created',
    version: 2,
    data: automationSchema,
  }),
  automationUpdated: defineEvent({
    type: 'automation.updated',
    version: 2,
    data: automationSchema,
  }),
  automationDeleted: defineEvent({
    type: 'automation.deleted',
    version: 2,
    data: automationSchema,
  }),
  automationEnabled: defineEvent({
    type: 'automation.enabled',
    version: 2,
    data: automationSchema,
  }),
  automationDisabled: defineEvent({
    type: 'automation.disabled',
    version: 2,
    data: automationSchema,
  }),
  runStarted: defineEvent({
    type: 'automation.run.started',
    version: 1,
    data: automationRunSchema,
  }),
  runCompleted: defineEvent({
    type: 'automation.run.completed',
    version: 1,
    data: automationRunSchema,
  }),
  runFailed: defineEvent({
    type: 'automation.run.failed',
    version: 1,
    data: automationRunSchema,
  }),
  actionFailed: defineEvent({
    type: 'automation.action.failed',
    version: 1,
    data: automationActionResultSchema,
  }),
  notificationsFiled: defineEvent({
    type: 'automation.notifications.filed',
    version: 1,
    data: notificationsFiled,
  }),
  notificationsRead: defineEvent({
    type: 'automation.notifications.read',
    version: 1,
    data: notificationsRead,
  }),
  deliveryUpdated: defineEvent({
    type: 'automation.delivery.updated',
    version: 1,
    data: deliveryUpdated,
  }),
};

export type AutomationCreated = EventOf<typeof automationEvents.automationCreated>;
export type AutomationUpdated = EventOf<typeof automationEvents.automationUpdated>;
export type AutomationDeleted = EventOf<typeof automationEvents.automationDeleted>;
export type AutomationEnabled = EventOf<typeof automationEvents.automationEnabled>;
export type AutomationDisabled = EventOf<typeof automationEvents.automationDisabled>;
export type AutomationRunStarted = EventOf<typeof automationEvents.runStarted>;
export type AutomationRunCompleted = EventOf<typeof automationEvents.runCompleted>;
export type AutomationRunFailed = EventOf<typeof automationEvents.runFailed>;
export type AutomationActionFailed = EventOf<typeof automationEvents.actionFailed>;
export type NotificationsFiled = EventOf<typeof automationEvents.notificationsFiled>;
export type NotificationsRead = EventOf<typeof automationEvents.notificationsRead>;
export type DeliveryUpdated = EventOf<typeof automationEvents.deliveryUpdated>;
export type AutomationEvent = EventOfValues<typeof automationEvents>;
