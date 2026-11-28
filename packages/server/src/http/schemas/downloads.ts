// Downloads resource schemas — a content type whose whole structure is an
// ordered set of media-library assets. The Fastify routes validate
// requests/responses against these, the OpenAPI spec is built from them, and
// the frontend SDK is generated off that spec.
import { z } from 'zod';
import {
  addDownloadAssetInputSchema,
  downloadFileSchema,
  downloadSortSchema,
  downloadStatusSchema,
  downloadViewSchema,
  reorderDownloadAssetsInputSchema,
  idSchema,
} from '@headless-lms/core/schemas';
import { anyOf, ListQuery, paginated } from './shared.js';

export const DownloadStatus = downloadStatusSchema;
export type DownloadStatus = z.infer<typeof DownloadStatus>;

export const Download = downloadViewSchema;
export type Download = z.infer<typeof Download>;

export const DownloadFile = downloadFileSchema;
export type DownloadFile = z.infer<typeof DownloadFile>;
export const DownloadFilesPage = paginated(DownloadFile);

export const CreateDownload = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5_000).default(''),
  category: z.string().trim().max(100).default(''),
});
export type CreateDownload = z.infer<typeof CreateDownload>;

export const UpdateDownload = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(5_000).optional(),
  category: z.string().trim().max(100).optional(),
  status: DownloadStatus.optional(),
  thumbnailAssetId: idSchema.nullable().optional(),
});
export type UpdateDownload = z.infer<typeof UpdateDownload>;

export const DownloadsQuery = ListQuery.extend({
  sort: downloadSortSchema.optional().describe('Default `-createdAt`'),
  status: anyOf(DownloadStatus)
    .optional()
    .describe('Repeat the parameter for several, e.g. `status=draft&status=published`'),
  category: anyOf(z.string().min(1).max(100))
    .optional()
    .describe(
      'Repeat the parameter for several; a value is matched whole, commas included, e.g. `category=Design&category=Design, UX`',
    ),
});
export type DownloadsQuery = z.infer<typeof DownloadsQuery>;

export const DownloadsPage = paginated(Download);
export type DownloadsPage = z.infer<typeof DownloadsPage>;

export const AddDownloadAsset = addDownloadAssetInputSchema;
export type AddDownloadAsset = z.infer<typeof AddDownloadAsset>;

/** `null` restores the `filename` fallback. */
export const RenameDownloadAsset = z.object({
  displayName: z.string().trim().min(1).max(255).nullable(),
});
export type RenameDownloadAsset = z.infer<typeof RenameDownloadAsset>;

export const ReorderDownloadAssets = reorderDownloadAssetsInputSchema;
export type ReorderDownloadAssets = z.infer<typeof ReorderDownloadAssets>;

export const DownloadIdParam = z.object({ downloadId: z.string() });
export type DownloadIdParam = z.infer<typeof DownloadIdParam>;

export const DownloadAssetParams = z.object({
  downloadId: z.string(),
  assetId: z.string(),
});
export type DownloadAssetParams = z.infer<typeof DownloadAssetParams>;

export const DownloadSummary = z.object({
  people: z
    .number()
    .int()
    .nullable()
    .describe(
      'People with active access to the download, directly or through a bundle. Null without `access:read`.',
    ),
  files: z
    .number()
    .int()
    .nullable()
    .describe('Files ready to download. Null without `downloads:read` on the download.'),
  size: z
    .number()
    .int()
    .nullable()
    .describe('Total size of those files in bytes. Null without `downloads:read` on the download.'),
});
export type DownloadSummary = z.infer<typeof DownloadSummary>;
