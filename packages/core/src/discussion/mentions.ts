import type { MentionItemType, MentionView } from '../types/index.js';
import { authorName, authorsById } from './authors.js';
import type { AuthorProfileReader, DiscussionRepository } from './ports.js';

const TOKEN = /<@([A-Za-z0-9_-]+)>/g;
export const UNNAMED = 'A member';

export function mentionTokens(...texts: string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(TOKEN)) {
      found.add(match[1]!);
    }
  }
  return [...found];
}

export async function nameMentions(
  text: string,
  nameOf: (orgUserId: string) => Promise<string>,
): Promise<string> {
  const names = new Map<string, string>();
  for (const orgUserId of mentionTokens(text)) {
    names.set(orgUserId, await nameOf(orgUserId));
  }
  return text.replace(TOKEN, (_token, orgUserId: string) => names.get(orgUserId) ?? UNNAMED);
}

export function keepAllowed(tokens: string[], allowed: string[]): string[] {
  const kept = new Set(allowed);
  return tokens.filter((token) => kept.has(token));
}

export async function mentionViews(
  mentions: Pick<DiscussionRepository, 'mentionsForItems'>,
  profiles: AuthorProfileReader,
  orgId: string,
  itemType: MentionItemType,
  itemIds: string[],
): Promise<Record<string, MentionView[]>> {
  if (itemIds.length === 0) {
    return {};
  }
  const byItem = await mentions.mentionsForItems(orgId, itemType, [...new Set(itemIds)]);
  const people = [...new Set(Object.values(byItem).flat())];
  const records = people.length > 0 ? await authorsById(profiles, orgId, people) : {};
  return Object.fromEntries(
    Object.entries(byItem).map(([itemId, orgUserIds]) => [
      itemId,
      orgUserIds.flatMap((orgUserId) => {
        const record = records[orgUserId];
        return record ? [{ orgUserId, name: authorName(record) || UNNAMED }] : [];
      }),
    ]),
  );
}

export const UNNAMED_MEMBER = UNNAMED;
