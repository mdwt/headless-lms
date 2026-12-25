import { z } from 'zod';
import { idSchema } from './shared.js';

export const assetKindSchema = z.enum(['image', 'video', 'audio', 'document']);
export type AssetKind = z.infer<typeof assetKindSchema>;

export const assetSourceSchema = z.enum(['library', 'member']);
export type AssetSource = z.infer<typeof assetSourceSchema>;

export const assetStatusSchema = z.enum(['pending', 'processing', 'ready', 'failed']);
export type AssetStatus = z.infer<typeof assetStatusSchema>;

export const videoDeliverySchema = z.enum(['file', 'hls']);
export type VideoDelivery = z.infer<typeof videoDeliverySchema>;

export const assetSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    key: z.string().trim().min(1),
    kind: assetKindSchema,
    source: assetSourceSchema,
    filename: z.string().trim().min(1),
    contentType: z.string().trim().min(1),
    size: z.number().int().min(0),
    status: assetStatusSchema,
    uploadedBy: idSchema,
    contentId: idSchema.nullable(),
    host: z.string().trim().min(1),
    durationSeconds: z.number().min(0).nullable(),
    failureReason: z.string().nullable(),
    processingPercent: z.number().int().min(0).max(100).nullable(),
    uploadExpiresAt: z.coerce.date().nullable(),
    checkedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Asset = z.output<typeof assetSchema>;
export type AssetInput = z.input<typeof assetSchema>;

export const assetUsageReportSchema = z
  .object({
    orgId: idSchema,
    host: z.string().trim().min(1),
    day: z.iso.date(),
    videos: z.number().int().min(0),
    storedSeconds: z.number().min(0),
    storedBytes: z.number().int().min(0),
    provider: z
      .object({
        deliveredSeconds: z.number().nullable(),
        storedSeconds: z.number().nullable(),
        storedBytes: z.number().nullable(),
      })
      .strict(),
    providerRead: z.boolean().default(true),
  })
  .strict();
export type AssetUsageReport = z.infer<typeof assetUsageReportSchema>;

export const assetListItemSchema = z
  .object({
    orgId: idSchema.describe('The organization the file belongs to.'),
    id: idSchema,
    kind: assetKindSchema.describe(
      'The media class, derived by the server from the content type. A member upload is an `image` only when it is PNG, JPEG, GIF, WebP or AVIF.',
    ),
    source: assetSourceSchema.describe(
      "Where the file came from: `library` is the organization's media, `member` is a person's own upload.",
    ),
    filename: z.string().describe('The name the file was uploaded under.'),
    contentType: z
      .string()
      .describe(
        'The MIME type of the uploaded file: the one declared when the upload was registered, replaced by the stored one when a library upload is confirmed. How a video plays is `delivery`, not this.',
      ),
    size: z
      .number()
      .int()
      .min(0)
      .describe(
        'The stored size in bytes. For a library video, the size declared when it was registered, replaced by the figure of its video host when the host reports one. 0 for any other file while pending.',
      ),
    status: assetStatusSchema.describe(
      '`pending` from registering the upload until its file has arrived. `processing` while the video host encodes a library video. `ready` when the file can be used. `failed` when a library video could not be uploaded or encoded, or its video host no longer has it; `failureReason` says why. Only a library video is ever `processing` or `failed`.',
    ),
    uploadedBy: idSchema.describe('The org user id of the person who registered the upload.'),
    contentId: idSchema
      .nullable()
      .describe(
        'The course, download, community or event the file was uploaded for. Null for a library file uploaded for none and for every member upload.',
      ),
    url: z
      .string()
      .nullable()
      .describe(
        'A short-lived signed URL that shows the file, returned to every caller who may read the asset. For a library video, the link that plays it, the way `delivery` says. Null unless `ready`, and for a video whose link could not be signed.',
      ),
    downloadUrl: z
      .string()
      .nullable()
      .describe(
        'A short-lived signed URL that downloads a ready library file under its filename. Null unless `ready`, for every member upload, and for a video whose host has no file to hand out or whose link could not be signed.',
      ),
    host: z
      .string()
      .describe(
        'Where the file is kept: `storage` for the object storage of the installation, otherwise the id of the video host that holds the video, such as `cloudflare`.',
      ),
    delivery: videoDeliverySchema
      .nullable()
      .describe(
        'How `url` is played. `file`: it is the file itself. `hls`: it is an HLS manifest, for an HLS player. Always `file` for a file that is not a video. Null when `url` is null.',
      ),
    durationSeconds: z
      .number()
      .nullable()
      .describe(
        'The length of a library video in seconds. Null unless its video host reported it.',
      ),
    failureReason: z
      .string()
      .nullable()
      .describe('Why a library video failed. Null unless `failed`.'),
    processingPercent: z
      .number()
      .int()
      .nullable()
      .describe(
        'How far the encoding of a library video is, 0 to 100. Null unless `processing` on a video host that reports it.',
      ),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type AssetListItem = z.infer<typeof assetListItemSchema>;

export const assetDetailSchema = assetListItemSchema;
export type AssetDetail = z.infer<typeof assetDetailSchema>;

export const assetUseKindSchema = z.enum(['thumbnail', 'file', 'cover', 'background', 'icon']);
export type AssetUseKind = z.infer<typeof assetUseKindSchema>;

export const assetUseItemTypeSchema = z.enum([
  'course',
  'download',
  'community',
  'event',
  'space',
  'activity',
]);
export type AssetUseItemType = z.infer<typeof assetUseItemTypeSchema>;

export const assetUseSchema = z
  .object({
    kind: assetUseKindSchema.describe(
      'How the file is used: `thumbnail` of a course, download, community or event; `file` of a lesson, download or event; `cover`, `background` or `icon` of a space.',
    ),
    item: z
      .object({
        type: assetUseItemTypeSchema.describe('What the item is. `activity` is a lesson.'),
        id: idSchema.describe('The id of the item.'),
        title: z.string().describe('The title of the item, or the name of a space.'),
        parentId: idSchema
          .nullable()
          .describe(
            'The course a lesson belongs to, the community a space belongs to. Null for a course, download, community or event.',
          ),
      })
      .strict()
      .describe('The item that uses the file.'),
  })
  .strict();
export type AssetUse = z.infer<typeof assetUseSchema>;

export const requestUploadInputSchema = z
  .object({
    filename: z.string().trim().min(1).max(255),
    contentType: z.string().trim().min(1).max(255),
    source: assetSourceSchema.optional(),
    contentId: idSchema.optional(),
    size: z.number().int().min(0).optional(),
    asFile: z.boolean().optional(),
  })
  .strict();
export type RequestUploadInput = z.infer<typeof requestUploadInputSchema>;

const uploadTicketFields = {
  asset: assetDetailSchema.describe('The registered file, `pending` until it is confirmed.'),
  uploadUrl: z
    .string()
    .trim()
    .min(1)
    .describe('The URL to send the bytes of the file to, the way `protocol` says.'),
  expiresInSeconds: z
    .number()
    .int()
    .positive()
    .describe('How long `uploadUrl` accepts the upload, in seconds from now.'),
};

export const uploadTicketSchema = z.discriminatedUnion('protocol', [
  z
    .object({
      ...uploadTicketFields,
      protocol: z.literal('put').describe('One PUT of the whole file to `uploadUrl`.'),
      method: z.literal('PUT').describe('The HTTP method to send the bytes with.'),
      headers: z
        .record(z.string(), z.string())
        .describe('Headers to send with the upload, exactly as given.'),
    })
    .strict(),
  z
    .object({
      ...uploadTicketFields,
      protocol: z
        .literal('chunked-put')
        .describe(
          'PUTs of the file in order, in chunks, each with `Content-Range: bytes <first>-<last>/<total>`.',
        ),
      chunkSize: z
        .number()
        .int()
        .positive()
        .describe('The size of every chunk in bytes. The last chunk is whatever remains.'),
    })
    .strict(),
  z
    .object({
      ...uploadTicketFields,
      protocol: z.literal('tus').describe('An upload with the tus 1.0.0 protocol.'),
      create: z
        .boolean()
        .describe(
          'When true, `uploadUrl` is a creation endpoint: create the upload there with `metadata`. When false, the upload exists: send its bytes to `uploadUrl`.',
        ),
      headers: z
        .record(z.string(), z.string())
        .describe('Headers to send with every request, exactly as given.'),
      metadata: z
        .record(z.string(), z.string())
        .describe('The tus metadata to create the upload with.'),
      chunkSize: z
        .number()
        .int()
        .positive()
        .nullable()
        .describe('The chunk size to use, in bytes. Null when any size will do.'),
    })
    .strict(),
]);
export type UploadTicket = z.infer<typeof uploadTicketSchema>;

export const assetSortSchema = z.enum([
  'filename',
  '-filename',
  'size',
  '-size',
  'createdAt',
  '-createdAt',
]);
export type AssetSort = z.infer<typeof assetSortSchema>;

export const assetsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: assetSortSchema.optional(),
    kind: assetKindSchema.optional(),
    source: assetSourceSchema.optional(),
    contentId: idSchema.optional(),
    downloadable: z.literal(true).optional(),
    delivery: videoDeliverySchema.optional(),
  })
  .strict();
export type AssetsQuery = z.infer<typeof assetsQuerySchema>;
