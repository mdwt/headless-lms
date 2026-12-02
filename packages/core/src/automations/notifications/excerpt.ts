import { UNNAMED } from '../../discussion/index.js';
import type { SubjectRef } from '../../types/index.js';

const MENTION = /<@([A-Za-z0-9_-]+)>/g;

const EXCERPT_LENGTH: Partial<Record<SubjectRef['type'], number>> = {
  comment: 280,
  message: 140,
};

export const MENTION_PATTERN = MENTION.source;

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
  return flat.length <= max ? flat : flat.slice(0, max);
}
