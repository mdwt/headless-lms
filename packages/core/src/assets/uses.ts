import type { AssetUse, AssetUseItemType } from '../types/index.js';

const NAMED_USES = 3;

const ITEM_NOUN: Record<AssetUseItemType, string> = {
  course: 'course',
  download: 'download',
  community: 'community',
  event: 'event',
  space: 'space',
  activity: 'lesson',
};

function itemPhrase(item: AssetUse['item']): string {
  const noun = ITEM_NOUN[item.type];
  const title = item.title.trim();
  return title ? `the ${noun} "${title}"` : `an untitled ${noun}`;
}

export function describeUse(use: AssetUse): string {
  const item = itemPhrase(use.item);
  switch (use.kind) {
    case 'file':
      return `as a file in ${item}`;
    default:
      return `as the ${use.kind} of ${item}`;
  }
}

function list(phrases: string[]): string {
  if (phrases.length <= 1) {
    return phrases.join('');
  }
  return `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]}`;
}

export function inUseMessage(uses: AssetUse[]): string {
  const phrases = [...new Set(uses.map(describeUse))];
  const named = phrases.slice(0, NAMED_USES);
  const others = phrases.length - named.length;
  const parts =
    others > 0 ? [...named, `${others} other ${others === 1 ? 'place' : 'places'}`] : named;
  return `This file is used ${list(parts)}, so it can't be deleted.`;
}
