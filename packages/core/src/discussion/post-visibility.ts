import type { PostStatus } from '../types/index.js';

export const READER_STATUSES: readonly PostStatus[] = ['published'];
export const MODERATOR_STATUSES: readonly PostStatus[] = ['published', 'pending', 'removed'];
