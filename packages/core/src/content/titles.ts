import type { Activity } from '../types/index.js';

export function activityTitle(activity: Pick<Activity, 'settings'>): string {
  const title = (activity.settings as { title?: unknown } | null)?.title;
  return typeof title === 'string' ? title : '';
}
