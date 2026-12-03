import { UNNAMED } from '../../discussion/index.js';
import type { SubjectRef } from '../../types/index.js';

const MENTION = /<@([A-Za-z0-9_-]+)>/g;

const EXCERPT_LENGTH: Partial<Record<SubjectRef['type'], number>> = {
  comment: 280,
  message: 140,
};

export const MENTION_PATTERN = MENTION.source;

export const SENT_PHOTO_EXCERPT = 'sent a photo';

export const PHOTO_EXCERPT = 'a photo';

export function notificationExcerpt(
  type: SubjectRef['type'],
  body: string | null,
  names: Record<string, string>,
): string | null {
  const max = EXCERPT_LENGTH[type];
  if (max === undefined || body === null) {
    return null;
  }
  const named = body.replace(MENTION, (_, id: string) => `@${names[id] ?? UNNAMED}`);
  const flat = named.replace(/\s+/g, ' ').trim();
  if (type === 'message' && flat === '') {
    return PHOTO_EXCERPT;
  }
  return flat.length <= max ? flat : flat.slice(0, max);
}
