import type { DomainEvent } from '../shared/ports.js';
import type { AutomationRunEvent, JsonValue } from '../types/index.js';
import { publicDataSchema } from './catalog.js';

export const SCHEDULE_FIRED = 'automation.schedule.fired';

function publicEventData(event: DomainEvent): JsonValue {
  const parsed =
    event.type === SCHEDULE_FIRED
      ? { success: true as const, data: event.data }
      : publicDataSchema(event.type)?.safeParse(event.data);
  return parsed?.success ? (JSON.parse(JSON.stringify(parsed.data)) as JsonValue) : null;
}

export function publicRunEvent(event: DomainEvent): AutomationRunEvent {
  const { type, version, id, orgId, occurredAt } = event;
  return { type, version, id, orgId, occurredAt, data: publicEventData(event) };
}
