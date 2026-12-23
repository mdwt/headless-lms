import { z } from 'zod';
import type { PendingUpload } from '@headless-lms/core/assets';
import type {
  AssetsQuery as DomainAssetsQuery,
  RequestUploadInput as DomainRequestUploadInput,
} from '@headless-lms/core/types';
import {
  assetDetailSchema,
  assetKindSchema,
  assetListItemSchema,
  assetSortSchema,
  assetSourceSchema,
  assetStatusSchema,
  assetUseSchema,
  uploadTicketSchema,
  videoDeliverySchema,
} from '@headless-lms/core/schemas';
import { PageQuery, paginated, queryTrue, type Matches } from './shared.js';

export const AssetKind = assetKindSchema.describe(
  'The media class, derived by the server from the content type.',
);
export type AssetKind = z.infer<typeof AssetKind>;

export const AssetSource = assetSourceSchema.describe(
  "Where the file came from: `library` is the org's media, `member` is a person's own upload.",
);
export type AssetSource = z.infer<typeof AssetSource>;

export const AssetStatus = assetStatusSchema;
export type AssetStatus = z.infer<typeof AssetStatus>;

export const AssetListItem = assetListItemSchema;
export type AssetListItem = z.infer<typeof AssetListItem>;

export const AssetDetail = assetDetailSchema;
export type AssetDetail = z.infer<typeof AssetDetail>;

export const AssetsQuery = z.strictObject({
  page: PageQuery.shape.page,
  pageSize: PageQuery.shape.pageSize,
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('Keeps files whose filename contains this text, ignoring case.'),
  sort: assetSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `-createdAt` when absent. `filename`: the filename, ignoring case. `size`: the stored size in bytes. `createdAt`: when the upload was registered.',
    ),
  kind: AssetKind.optional().describe(
    'Keeps files of this media class: `image`, `video`, `audio` or `document`.',
  ),
  source: AssetSource.optional().describe(
    "`library` lists the organization's media, `member` lists people's own uploads. `library` when absent.",
  ),
  contentId: z
    .string()
    .optional()
    .describe(
      'The id of a course, download, community or event. Keeps the files uploaded for that item.',
    ),
  downloadable: queryTrue()
    .optional()
    .describe(
      '`true` keeps the files that have a `downloadUrl`: the ready library files, without the videos whose video host has no file to hand out. These are the files a download or an event can use. `true` is the only value; leave it out to list every file.',
    ),
  delivery: videoDeliverySchema
    .optional()
    .describe(
      'Keeps files by how they are handed out, whatever their `status`. `file`: as the file itself, which is every file except a library video on a video host. `hls`: as an HLS manifest, which is a library video on a video host. Leave it out to list both.',
    ),
});
export type AssetsQuery = z.infer<typeof AssetsQuery>;
type _AssetsQueryMatches = Matches<DomainAssetsQuery, AssetsQuery>;

export const AssetsPage = paginated(AssetListItem);
export type AssetsPage = z.infer<typeof AssetsPage>;

export const AssetUse = assetUseSchema;
export type AssetUse = z.infer<typeof AssetUse>;

export const AssetUseList = z.array(AssetUse);
export type AssetUseList = z.infer<typeof AssetUseList>;

export const AssetIdParam = z.object({ assetId: z.string().describe('The asset id.') });
export type AssetIdParam = z.infer<typeof AssetIdParam>;

export const RequestUpload = z
  .object({
    filename: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .describe('The name of the file. A download of it is saved under this name.'),
    contentType: z
      .string()
      .min(1)
      .max(255)
      .describe(
        'The MIME type of the file. The media class is derived from it. For a member upload any type is accepted, only `image/png`, `image/jpeg`, `image/gif`, `image/webp` and `image/avif` count as images, and the stored type and size are checked when the upload is confirmed.',
      ),
    source: AssetSource.optional().describe(
      "`library` registers a file of the organization's media. `member` registers a file of the caller's own: a profile photo, a post cover, a file shown in their post, a message attachment. `library` when absent.",
    ),
    contentId: z
      .string()
      .optional()
      .describe(
        'The course, download, community or event a library file is for; the asset records it. Not allowed with `source: member`.',
      ),
    size: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        'The size of the file in bytes. Required, and more than 0, for a library video. Ignored for every other file.',
      ),
    asFile: z
      .boolean()
      .optional()
      .describe(
        'True keeps a library video as a plain file people can save, such as a video in the File block of a lesson, instead of sending it to the video host that streams it. False when absent. A video uploaded for a download or an event is always kept as a file. Ignored for every other file.',
      ),
  })
  .strict();
export type RequestUpload = z.infer<typeof RequestUpload>;
type _RequestUploadMatches = Matches<DomainRequestUploadInput, RequestUpload>;

export const UploadTicket = uploadTicketSchema;
export type UploadTicket = z.infer<typeof UploadTicket>;
type UploadInstruction<T> = T extends unknown ? Omit<T, 'asset'> : never;
type _UploadTicketMatches = Matches<
  UploadInstruction<UploadTicket>,
  UploadInstruction<PendingUpload>
>;
