import { contentEvents } from '../content/index.js';
import type { EventBus } from '../shared/ports.js';
import type { ProgressService } from './ports.js';
import { isActivityPublished } from './service.js';

export function attachProgressListeners(
  bus: EventBus,
  progress: Pick<ProgressService, 'recountCourse'>,
): void {
  bus.subscribe(contentEvents.activityUpdated, async (event) => {
    if (event.data.wasPublished === isActivityPublished(event.data.settings)) {
      return;
    }
    await progress.recountCourse(event.orgId, event.data.courseId, event.data.id);
  });
  bus.subscribe(contentEvents.activityDeleted, (event) =>
    progress.recountCourse(event.orgId, event.data.courseId, event.data.id),
  );
  bus.subscribe(contentEvents.moduleDeleted, (event) =>
    progress.recountCourse(event.orgId, event.data.courseId),
  );
}
