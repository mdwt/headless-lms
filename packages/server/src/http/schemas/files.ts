// File proxy schemas. Every file is fetched from a stable URL that checks access
// on each request and answers 302 with a signed storage URL.
import { z } from 'zod';
import { spaceImageSchema } from '@headless-lms/core/schemas';

export const CourseThumbnailParams = z.object({ courseId: z.string().describe('The course id.') });
export type CourseThumbnailParams = z.infer<typeof CourseThumbnailParams>;

export const DownloadThumbnailParams = z.object({
  downloadId: z.string().describe('The download id.'),
});
export type DownloadThumbnailParams = z.infer<typeof DownloadThumbnailParams>;

export const CommunityThumbnailParams = z.object({
  communityId: z.string().describe('The community id.'),
});
export type CommunityThumbnailParams = z.infer<typeof CommunityThumbnailParams>;

export const SpaceImageParams = z.object({
  spaceId: z.string().describe('The space id.'),
  image: spaceImageSchema.describe('Which image of the space.'),
});
export type SpaceImageParams = z.infer<typeof SpaceImageParams>;

export const ActivityFileParams = z.object({
  activityId: z.string().describe('The activity id.'),
  assetId: z.string().describe('The asset id.'),
});
export type ActivityFileParams = z.infer<typeof ActivityFileParams>;

export const DownloadFileParams = z.object({
  downloadId: z.string().describe('The download id.'),
  assetId: z.string().describe('The asset id.'),
});
export type DownloadFileParams = z.infer<typeof DownloadFileParams>;

export const EventThumbnailParams = z.object({ eventId: z.string().describe('The event id.') });
export type EventThumbnailParams = z.infer<typeof EventThumbnailParams>;

export const EventFileParams = z.object({
  eventId: z.string().describe('The event id.'),
  assetId: z.string().describe('The asset id.'),
});
export type EventFileParams = z.infer<typeof EventFileParams>;

export const PostCoverParams = z.object({ postId: z.string().describe('The post id.') });
export type PostCoverParams = z.infer<typeof PostCoverParams>;

export const PostAssetParams = z.object({
  postId: z.string().describe('The post id.'),
  assetId: z.string().describe('The asset id.'),
});
export type PostAssetParams = z.infer<typeof PostAssetParams>;

export const MessageAttachmentParams = z.object({
  chatId: z.string().describe('The chat id.'),
  messageId: z.string().describe('The message id.'),
  assetId: z.string().describe('The asset id.'),
});
export type MessageAttachmentParams = z.infer<typeof MessageAttachmentParams>;

export const UploadFileParams = z.object({ id: z.string().describe('The upload id.') });
export type UploadFileParams = z.infer<typeof UploadFileParams>;
