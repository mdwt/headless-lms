// File proxy schemas. Every file is fetched from a stable URL that checks access
// on each request and answers 302 with a signed storage URL.
import { z } from 'zod';
import { linkedFileSortSchema, spaceImageSchema } from '@headless-lms/core/schemas';
import { ListQuery } from './shared.js';

export const LinkedFilesQuery = ListQuery.extend({
  sort: linkedFileSortSchema
    .optional()
    .describe(
      'Default `position`, the order the files were put in. `name` is the name a file is shown and saved under: its display name, else its filename. Ties break on id.',
    ),
});

export const CourseThumbnailParams = z.object({ courseId: z.string() });
export type CourseThumbnailParams = z.infer<typeof CourseThumbnailParams>;

export const DownloadThumbnailParams = z.object({ downloadId: z.string() });
export type DownloadThumbnailParams = z.infer<typeof DownloadThumbnailParams>;

export const CommunityThumbnailParams = z.object({ communityId: z.string() });
export type CommunityThumbnailParams = z.infer<typeof CommunityThumbnailParams>;

export const SpaceImageParams = z.object({ spaceId: z.string(), image: spaceImageSchema });
export type SpaceImageParams = z.infer<typeof SpaceImageParams>;

export const ActivityFileParams = z.object({ activityId: z.string(), assetId: z.string() });
export type ActivityFileParams = z.infer<typeof ActivityFileParams>;

export const DownloadFileParams = z.object({ downloadId: z.string(), assetId: z.string() });
export type DownloadFileParams = z.infer<typeof DownloadFileParams>;

export const EventThumbnailParams = z.object({ eventId: z.string() });
export type EventThumbnailParams = z.infer<typeof EventThumbnailParams>;

export const EventFileParams = z.object({ eventId: z.string(), assetId: z.string() });
export type EventFileParams = z.infer<typeof EventFileParams>;

export const PostCoverParams = z.object({ postId: z.string() });
export type PostCoverParams = z.infer<typeof PostCoverParams>;

export const PostAssetParams = z.object({ postId: z.string(), assetId: z.string() });
export type PostAssetParams = z.infer<typeof PostAssetParams>;

export const MessageAttachmentParams = z.object({
  chatId: z.string(),
  messageId: z.string(),
  assetId: z.string(),
});
export type MessageAttachmentParams = z.infer<typeof MessageAttachmentParams>;

export const UploadFileParams = z.object({ id: z.string() });
export type UploadFileParams = z.infer<typeof UploadFileParams>;
