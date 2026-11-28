import { describe, expect, it, vi } from 'vitest';
import { contentEvents } from '../content/index.js';
import type { DomainEvent, EventBus } from '../shared/ports.js';
import { attachProgressListeners } from './listeners.js';

const AT = new Date('2026-01-01T00:00:00Z');

function fakeBus() {
  const handlers = new Map<string, (event: DomainEvent) => Promise<void>>();
  const bus = {
    subscribe: (definition: { type: string }, handler: (event: DomainEvent) => Promise<void>) => {
      handlers.set(definition.type, handler);
    },
  } as unknown as EventBus;
  return { bus, handlers };
}

const activity = {
  orgId: 'org-1',
  id: 'act_1',
  moduleId: 'mod_1',
  courseId: 'crs_1',
  seq: 0,
  settings: { published: false },
  createdAt: AT,
  updatedAt: AT,
};

describe('attachProgressListeners', () => {
  it('recounts the completers of an updated or deleted lesson and every learner of a deleted module', async () => {
    const { bus, handlers } = fakeBus();
    const recountCourse = vi.fn(async () => {});
    attachProgressListeners(bus, { recountCourse });
    await handlers.get(contentEvents.activityUpdated.type)!(
      contentEvents.activityUpdated.make({
        orgId: 'org-1',
        data: { ...activity, wasPublished: true },
      }) as DomainEvent,
    );
    await handlers.get(contentEvents.activityDeleted.type)!(
      contentEvents.activityDeleted.make({ orgId: 'org-1', data: activity }) as DomainEvent,
    );
    await handlers.get(contentEvents.moduleDeleted.type)!(
      contentEvents.moduleDeleted.make({
        orgId: 'org-1',
        data: {
          orgId: 'org-1',
          id: 'mod_1',
          courseId: 'crs_1',
          title: 'Module 1',
          seq: 0,
          createdAt: AT,
          updatedAt: AT,
        },
      }) as DomainEvent,
    );
    expect(recountCourse.mock.calls).toEqual([
      ['org-1', 'crs_1', 'act_1'],
      ['org-1', 'crs_1', 'act_1'],
      ['org-1', 'crs_1'],
    ]);
  });

  it('recounts an updated lesson only when its published state changed', async () => {
    const { bus, handlers } = fakeBus();
    const recountCourse = vi.fn(async () => {});
    attachProgressListeners(bus, { recountCourse });
    const update = (id: string, settings: unknown, wasPublished?: boolean) =>
      handlers.get(contentEvents.activityUpdated.type)!(
        contentEvents.activityUpdated.make({
          orgId: 'org-1',
          data: {
            ...activity,
            id,
            settings: settings as never,
            ...(wasPublished !== undefined && { wasPublished }),
          },
        }) as DomainEvent,
      );
    await update('act_renamed', { title: 'Renamed' }, true);
    await update('act_still_published', { published: true }, true);
    await update('act_still_draft', { published: false }, false);
    await update('act_text_value', { published: 'draft' }, true);
    await update('act_no_settings', null, true);
    expect(recountCourse).not.toHaveBeenCalled();
    await update('act_unpublished', { published: false }, true);
    await update('act_published', { published: true }, false);
    await update('act_flag_cleared', {}, false);
    await update('act_older_event', { published: false });
    expect(recountCourse.mock.calls).toEqual([
      ['org-1', 'crs_1', 'act_unpublished'],
      ['org-1', 'crs_1', 'act_published'],
      ['org-1', 'crs_1', 'act_flag_cleared'],
      ['org-1', 'crs_1', 'act_older_event'],
    ]);
  });
});
