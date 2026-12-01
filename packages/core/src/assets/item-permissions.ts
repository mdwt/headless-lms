import type { ContentType, Permission } from '../types/index.js';

export const ITEM_WRITE_PERMISSION: Record<ContentType, Permission> = {
  course: 'courses:write',
  download: 'downloads:write',
  community: 'communities:write',
  event: 'events:write',
};
