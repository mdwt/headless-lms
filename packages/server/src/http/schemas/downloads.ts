// Downloads resource schemas — a content type whose whole structure is an
// ordered set of media-library assets. The Fastify routes validate
// requests/responses against these, the OpenAPI spec is built from them, and
// the frontend SDK is generated off that spec.
import { z } from 'zod';
import type { ListDownloadsQuery as DomainListDownloadsQuery } from '@headless-lms/core/types';
import {
  addDownloadAssetInputSchema,
  downloadDetailSchema,
  downloadFileSchema,
  downloadListItemSchema,
  downloadSortSchema,
  downloadStatusSchema,
  reorderDownloadAssetsInputSchema,
  idSchema,
} from '@headless-lms/core/schemas';
import { ListQuery, manyOf, paginated, queryBoolean, repeatedOf, type Matches } from './shared.js';

export const DownloadStatus = downloadStatusSchema;
export type DownloadStatus = z.infer<typeof DownloadStatus>;

export const DownloadListItem = downloadListItemSchema;
export type DownloadListItem = z.infer<typeof DownloadListItem>;

export const DownloadDetail = downloadDetailSchema;
export type DownloadDetail = z.infer<typeof DownloadDetail>;

export const DownloadFile = downloadFileSchema;
export type DownloadFile = z.infer<typeof DownloadFile>;

export const CreateDownload = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(5_000).default(''),
    category: z.string().trim().max(100).default(''),
  })
  .strict();
export type CreateDownload = z.infer<typeof CreateDownload>;

export const UpdateDownload = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(5_000).optional(),
    category: z.string().trim().max(100).optional(),
    status: DownloadStatus.optional().describe(
      '`published` publishes the download, `draft` unpublishes it.',
    ),
    thumbnailAssetId: idSchema
      .nullable()
      .optional()
      .describe('A ready library image to use as the cover; null clears it.'),
  })
  .strict();
export type UpdateDownload = z.infer<typeof UpdateDownload>;

export const DownloadsQuery = ListQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('Keeps downloads whose title or category contains this text, ignoring case.'),
  sort: downloadSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `-createdAt` when absent. `title` and `category` sort by that text ignoring case, `slug` and `status` by that value, `createdAt` and `updatedAt` by that date.',
    ),
  status: manyOf(DownloadStatus)
    .optional()
    .describe(
      'Keeps downloads with one of these statuses. Repeat the parameter or separate the values with commas.',
    ),
  category: repeatedOf(z.string().trim().max(100))
    .optional()
    .describe(
      'Keeps downloads in exactly one of these categories. Repeat the parameter to keep several; a comma is part of a category.',
    ),
  granted: queryBoolean()
    .optional()
    .describe(
      '`true` keeps the published downloads an active grant opens to the caller, directly or through a bundle. `false` keeps the others the caller can see.',
    ),
  permitted: queryBoolean()
    .optional()
    .describe(
      '`true` keeps the downloads the caller holds `downloads:read` on. `false` keeps the ones the caller sees only because a grant opens them.',
    ),
});
export type DownloadsQuery = z.infer<typeof DownloadsQuery>;
type _DownloadsQueryMatches = Matches<DomainListDownloadsQuery, DownloadsQuery>;

export const DownloadsPage = paginated(DownloadListItem);
export type DownloadsPage = z.infer<typeof DownloadsPage>;

export const AddDownloadAsset = addDownloadAssetInputSchema
  .extend({
    assetId: idSchema.describe('A ready library file.'),
    displayName: z
      .string()
      .optional()
      .describe('The name the download shows the file under; the filename when absent.'),
  })
  .strict();
export type AddDownloadAsset = z.infer<typeof AddDownloadAsset>;

export const RenameDownloadAsset = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .nullable()
      .describe('Null shows the filename again.'),
  })
  .strict();
export type RenameDownloadAsset = z.infer<typeof RenameDownloadAsset>;

export const ReorderDownloadAssets = reorderDownloadAssetsInputSchema
  .extend({
    assetIds: z
      .array(idSchema)
      .max(500)
      .describe('Every file of the download, once each, in the new order.'),
  })
  .strict();
export type ReorderDownloadAssets = z.infer<typeof ReorderDownloadAssets>;

export const DownloadIdParam = z.object({ downloadId: z.string().describe('The download id.') });
export type DownloadIdParam = z.infer<typeof DownloadIdParam>;

export const DownloadAssetParams = z.object({
  downloadId: z.string().describe('The download id.'),
  assetId: z.string().describe('The asset id.'),
});
export type DownloadAssetParams = z.infer<typeof DownloadAssetParams>;
