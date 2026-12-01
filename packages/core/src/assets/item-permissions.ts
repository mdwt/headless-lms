import type { ContentType, Permission } from '../types/index.js';

/** The permission that lets its holder upload for a content item and reach the files uploaded for it. */
export const ITEM_WRITE_PERMISSION: Record<ContentType, Permission> = {
  course: 'courses:write',
  download: 'downloads:write',
  community: 'communities:write',
  event: 'events:write',
};
