import { z } from 'zod';
import { assetKindSchema, assetStatusSchema, videoDeliverySchema } from './assets.js';
import { activityCommentsRuleSchema, commentSettingsSchema } from './discussion.js';
import { idSchema, jsonRecordSchema, jsonValueSchema } from './shared.js';

export const contentTypeSchema = z.enum(['course', 'download', 'community', 'event']);
export type ContentType = z.infer<typeof contentTypeSchema>;

export const courseStatusSchema = z.enum(['draft', 'published']);
export type CourseStatus = z.infer<typeof courseStatusSchema>;

export const courseSettingsSchema = z
  .object({
    transcriptDownloads: z
      .boolean()
      .describe('Whether learners may download the transcripts of the course videos.'),
    comments: commentSettingsSchema
      .optional()
      .describe(
        'The comment settings of the course activities. Absent until they are set; comments are then off.',
      ),
  })
  .strict();
export type CourseSettings = z.infer<typeof courseSettingsSchema>;

/** Defaults for keys a stored settings row doesn't carry (or no row at all). */
export const courseSettingsDefaults: CourseSettings = { transcriptDownloads: false };

export const activitySettingsSchema = z
  .object({
    comments: activityCommentsRuleSchema.optional(),
  })
  .strict();
export type ActivitySettings = z.infer<typeof activitySettingsSchema>;

export const bundleSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    name: z.string(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Bundle = z.output<typeof bundleSchema>;
export type BundleInput = z.input<typeof bundleSchema>;

export const bundleItemSchema = z
  .object({
    orgId: idSchema,
    bundleId: idSchema,
    contentId: idSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type BundleItem = z.output<typeof bundleItemSchema>;
export type BundleItemInput = z.input<typeof bundleItemSchema>;

export const bundleContentSchema = z
  .object({
    contentId: idSchema.describe('The course, download, community or event in the bundle.'),
    type: contentTypeSchema,
    title: z.string().describe('The title of that item.'),
  })
  .strict();
export type BundleContent = z.infer<typeof bundleContentSchema>;

export const bundleListItemSchema = bundleSchema
  .extend({
    items: z
      .array(bundleContentSchema)
      .describe('What the bundle holds, in the order it was added. Empty for an empty bundle.'),
  })
  .strict();
export type BundleListItem = z.output<typeof bundleListItemSchema>;

export const bundleDetailSchema = bundleListItemSchema;
export type BundleDetail = z.output<typeof bundleDetailSchema>;

export const bundleSortSchema = z.enum([
  'name',
  '-name',
  'createdAt',
  '-createdAt',
  'updatedAt',
  '-updatedAt',
]);
export type BundleSort = z.infer<typeof bundleSortSchema>;

export const listBundlesQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: bundleSortSchema.optional(),
  })
  .strict();
export type ListBundlesQuery = z.infer<typeof listBundlesQuerySchema>;

export const createBundleInputSchema = z
  .object({
    name: z.string(),
    /** Content to put in the bundle at creation — bundle and items land together. */
    contentIds: z.array(idSchema).optional(),
  })
  .strict();
export type CreateBundleInput = z.infer<typeof createBundleInputSchema>;

export const updateBundleInputSchema = z
  .object({
    name: z.string().optional(),
  })
  .strict();
export type UpdateBundleInput = z.infer<typeof updateBundleInputSchema>;

export const contentItemSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    type: contentTypeSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type ContentItem = z.output<typeof contentItemSchema>;
export type ContentItemInput = z.input<typeof contentItemSchema>;

export const courseSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    type: z.literal('course'),
    title: z.string(),
    slug: z
      .string()
      .describe('Made from the title when the course is created; unique in the organization.'),
    description: z.string().describe('Empty when none was written.'),
    status: courseStatusSchema.describe(
      '`draft` until it is published. A grant opens a published course only.',
    ),
    category: z.string().describe('A free label to group courses by. Empty when none was set.'),
    thumbnailAssetId: idSchema
      .nullable()
      .describe('The library image used as the cover; null without one.'),
    settings: courseSettingsSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Course = z.output<typeof courseSchema>;

export const courseProgressSummarySchema = z
  .object({
    percent: z
      .number()
      .int()
      .min(0)
      .max(100)
      .describe(
        'The lessons the caller completed as a share of the lessons of the course, rounded to a whole percent. 0 for a course without lessons.',
      ),
    completedLessons: z.number().int().min(0).describe('Lessons the caller completed.'),
    startedLessons: z
      .number()
      .int()
      .min(0)
      .describe('Lessons the caller opened and has not completed.'),
    completedAt: z.coerce
      .date()
      .nullable()
      .describe('When the caller completed the course; null until then.'),
    lastActivityAt: z.coerce
      .date()
      .nullable()
      .describe(
        "When the caller's progress on a published lesson of the course last changed; null before they open one.",
      ),
  })
  .strict();
export type CourseProgressSummary = z.output<typeof courseProgressSummarySchema>;

export const courseListItemSchema = courseSchema
  .extend({
    thumbnailUrl: z
      .string()
      .nullable()
      .describe(
        'The cover image: a public URL for a published course, a signed link that expires for a draft. Null without a cover.',
      ),
    lessonCount: z
      .number()
      .int()
      .min(0)
      .describe('The lessons of the course: its published activities.'),
    progress: courseProgressSummarySchema
      .nullable()
      .describe(
        "The caller's own progress through the lessons. Null unless the course is published and the caller holds an active grant to it or to a bundle that holds it, the same rule as the `granted` filter.",
      ),
  })
  .strict();
export type CourseListItem = z.output<typeof courseListItemSchema>;

export const courseDetailSchema = courseListItemSchema;
export type CourseDetail = z.output<typeof courseDetailSchema>;

export const activitySchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    moduleId: idSchema,
    courseId: idSchema,
    seq: z.number().int().min(0),
    settings: jsonValueSchema.nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Activity = z.output<typeof activitySchema>;
export type ActivityInput = z.input<typeof activitySchema>;

export const activityFileSchema = z
  .object({
    assetId: idSchema.describe('The library file.'),
    seq: z
      .number()
      .int()
      .describe('The position of the file among the files of the activity, from 0.'),
    status: assetStatusSchema
      .exclude(['pending'])
      .describe(
        '`ready` when the file can be shown or played. `processing` while the video host encodes a video. `failed` when a video could not be encoded, or its video host no longer has it. Always `ready` for a file that is not a video.',
      ),
    url: z
      .string()
      .nullable()
      .describe(
        'A signed link to the file that saves it under `filename` when opened directly; images, video and audio still play inline. For a video with `delivery: hls`, the link of its HLS manifest. It expires; read the activity again. Null unless `ready`.',
      ),
    delivery: videoDeliverySchema
      .nullable()
      .describe(
        'How `url` is played. `file`: it is the file itself. `hls`: it is an HLS manifest, for an HLS player. Always `file` for a file that is not a video. Null when `url` is null.',
      ),
    filename: z.string().describe('The name the file was uploaded with.'),
    contentType: z.string().describe('The media type stored with the file, such as `video/mp4`.'),
    size: z.number().int().min(0).describe('In bytes.'),
    kind: assetKindSchema,
  })
  .strict();
export type ActivityFile = z.infer<typeof activityFileSchema>;

export const activityListItemSchema = activitySchema
  .extend({
    files: z
      .array(activityFileSchema)
      .describe(
        'The library files the activity uses, in the order recorded when it was saved. A video that is `processing` or `failed` is listed without a link. Leaves out a `ready` video whose link could not be signed. Empty when it uses none.',
      ),
  })
  .strict();
export type ActivityListItem = z.output<typeof activityListItemSchema>;

export const activityDetailSchema = activityListItemSchema;
export type ActivityDetail = z.output<typeof activityDetailSchema>;

export const moduleSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    courseId: idSchema,
    title: z.string(),
    seq: z.number().int().min(0),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Module = z.output<typeof moduleSchema>;
export type ModuleInput = z.input<typeof moduleSchema>;

export const moduleActivitySchema = z
  .object({
    id: idSchema,
    seq: z.number().int().min(0).describe('The position of the activity in its module, from 0.'),
    title: z
      .string()
      .nullable()
      .describe('The title in the settings of the activity; null when it has none.'),
    type: z
      .string()
      .nullable()
      .describe(
        'The format of the content of the activity, as the editor that wrote it tagged it; null for an activity without content.',
      ),
    published: z
      .boolean()
      .describe('False for a draft activity, which only a holder of `courses:read` is given.'),
  })
  .strict();
export type ModuleActivity = z.infer<typeof moduleActivitySchema>;

export const moduleListItemSchema = moduleSchema
  .extend({
    activities: z
      .array(moduleActivitySchema)
      .describe('The activities of the module, in order. Empty for a module without any.'),
  })
  .strict();
export type ModuleListItem = z.output<typeof moduleListItemSchema>;

export const activityAssetSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    activityId: idSchema,
    assetId: idSchema,
    seq: z.number().int(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type ActivityAsset = z.output<typeof activityAssetSchema>;
export type ActivityAssetInput = z.input<typeof activityAssetSchema>;

export const saveActivityInputSchema = z
  .object({
    settings: jsonRecordSchema.nullable().optional(),
    assetIds: z.array(idSchema).optional(),
  })
  .strict();
export type SaveActivityInput = z.infer<typeof saveActivityInputSchema>;

export const updateActivityInputSchema = z
  .object({
    settings: z.record(z.string(), jsonValueSchema).optional(),
    assetIds: z.array(idSchema).optional(),
  })
  .strict();
export type UpdateActivityInput = z.infer<typeof updateActivityInputSchema>;

const catalogSorts = [
  'title',
  '-title',
  'slug',
  '-slug',
  'status',
  '-status',
  'category',
  '-category',
  'createdAt',
  '-createdAt',
  'updatedAt',
  '-updatedAt',
] as const;

export const courseSortSchema = z.enum([
  ...catalogSorts,
  'progress',
  '-progress',
  'lastActivityAt',
  '-lastActivityAt',
]);
export type CourseSort = z.infer<typeof courseSortSchema>;

export const courseProgressStateSchema = z.enum(['not_started', 'in_progress', 'completed']);
export type CourseProgressState = z.infer<typeof courseProgressStateSchema>;

export const listCoursesQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: courseSortSchema.optional(),
    status: z.array(courseStatusSchema).optional(),
    category: z.array(z.string()).optional(),
    granted: z.boolean().optional(),
    permitted: z.boolean().optional(),
    progress: courseProgressStateSchema.optional(),
  })
  .strict();
export type ListCoursesQuery = z.infer<typeof listCoursesQuerySchema>;

export const listContentQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: z.enum(['title', '-title']).optional(),
    type: z.array(contentTypeSchema).optional(),
    ids: z.array(idSchema).optional(),
  })
  .strict();
export type ListContentQuery = z.infer<typeof listContentQuerySchema>;

export const contentListItemSchema = z
  .object({
    id: idSchema,
    type: contentTypeSchema,
    title: z.string(),
    status: z
      .enum(['draft', 'published', 'canceled'])
      .describe('The status of the item. Only an event can be `canceled`.'),
  })
  .strict();
export type ContentListItem = z.output<typeof contentListItemSchema>;

export const createCourseInputSchema = z
  .object({
    title: z.string(),
    description: z.string().optional(),
    category: z.string().optional(),
  })
  .strict();
export type CreateCourseInput = z.infer<typeof createCourseInputSchema>;

export const updateCourseInputSchema = z
  .object({
    title: z.string().optional(),
    description: z.string().optional(),
    category: z.string().optional(),
    status: courseStatusSchema.optional(),
    thumbnailAssetId: idSchema.nullable().optional(),
    settings: courseSettingsSchema.partial().optional(),
  })
  .strict();
export type UpdateCourseInput = z.infer<typeof updateCourseInputSchema>;

export const downloadStatusSchema = z.enum(['draft', 'published']);
export type DownloadStatus = z.infer<typeof downloadStatusSchema>;

export const downloadSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    type: z.literal('download'),
    title: z.string(),
    slug: z
      .string()
      .describe('Made from the title when the download is created; unique in the organization.'),
    description: z.string().describe('Empty when none was written.'),
    status: downloadStatusSchema.describe(
      '`draft` until it is published. A grant opens a published download only.',
    ),
    category: z.string().describe('A free label to group downloads by. Empty when none was set.'),
    thumbnailAssetId: idSchema
      .nullable()
      .describe('The library image used as the cover; null without one.'),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Download = z.output<typeof downloadSchema>;
export type DownloadInput = z.input<typeof downloadSchema>;

export const downloadAssetSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    downloadId: idSchema,
    assetId: idSchema,
    seq: z.number().int(),
    displayName: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type DownloadAsset = z.output<typeof downloadAssetSchema>;
export type DownloadAssetInput = z.input<typeof downloadAssetSchema>;

export const downloadFileSchema = z
  .object({
    assetId: idSchema.describe('The library file.'),
    seq: z
      .number()
      .int()
      .describe('The position of the file in the download; files are listed lowest first.'),
    displayName: z
      .string()
      .nullable()
      .describe('The name the download shows the file under; null shows `filename`.'),
    filename: z.string().describe('The name the file was uploaded with.'),
    contentType: z
      .string()
      .describe('The media type stored with the file, such as `application/pdf`.'),
    size: z.number().int().min(0).describe('In bytes.'),
    url: z
      .string()
      .describe(
        'A signed link that saves the file under its display name, or its filename without one. It expires; read the download again.',
      ),
  })
  .strict();
export type DownloadFile = z.infer<typeof downloadFileSchema>;

export const downloadListItemSchema = downloadSchema
  .extend({
    thumbnailUrl: z
      .string()
      .nullable()
      .describe(
        'The cover image: a public URL for a published download, a signed link that expires for a draft. Null without a cover.',
      ),
    fileCount: z
      .number()
      .int()
      .min(0)
      .describe(
        'How many files the download holds: every attached file that is `ready`, including a video whose link could not be signed and which `files` therefore leaves out.',
      ),
    totalSize: z
      .number()
      .int()
      .min(0)
      .describe(
        'The size of the files `fileCount` counts together, in bytes, including a video whose link could not be signed and which `files` therefore leaves out.',
      ),
  })
  .strict();
export type DownloadListItem = z.output<typeof downloadListItemSchema>;

export const downloadDetailSchema = downloadListItemSchema
  .extend({
    files: z
      .array(downloadFileSchema)
      .describe(
        'The files of the download, in order. Leaves out a file that is not `ready` and a video whose link could not be signed. Empty for a download without files.',
      ),
    accessCount: z
      .number()
      .int()
      .min(0)
      .describe(
        'How many people hold an active grant to the download, directly or through a bundle. Returned to every caller who may read the download.',
      ),
  })
  .strict();
export type DownloadDetail = z.output<typeof downloadDetailSchema>;

export const downloadSortSchema = z.enum(catalogSorts);
export type DownloadSort = z.infer<typeof downloadSortSchema>;

export const listDownloadsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: downloadSortSchema.optional(),
    status: z.array(downloadStatusSchema).optional(),
    category: z.array(z.string()).optional(),
    granted: z.boolean().optional(),
    permitted: z.boolean().optional(),
  })
  .strict();
export type ListDownloadsQuery = z.infer<typeof listDownloadsQuerySchema>;

export const createDownloadInputSchema = z
  .object({
    title: z.string(),
    description: z.string().optional(),
    category: z.string().optional(),
  })
  .strict();
export type CreateDownloadInput = z.infer<typeof createDownloadInputSchema>;

export const updateDownloadInputSchema = z
  .object({
    title: z.string().optional(),
    description: z.string().optional(),
    category: z.string().optional(),
    status: downloadStatusSchema.optional(),
    thumbnailAssetId: idSchema.nullable().optional(),
  })
  .strict();
export type UpdateDownloadInput = z.infer<typeof updateDownloadInputSchema>;

export const addDownloadAssetInputSchema = z
  .object({
    assetId: idSchema,
    displayName: z.string().optional(),
  })
  .strict();
export type AddDownloadAssetInput = z.infer<typeof addDownloadAssetInputSchema>;

export const reorderDownloadAssetsInputSchema = z
  .object({
    assetIds: z.array(idSchema).max(500),
  })
  .strict();
export type ReorderDownloadAssetsInput = z.infer<typeof reorderDownloadAssetsInputSchema>;

export const communityStatusSchema = z.enum(['draft', 'published']);
export type CommunityStatus = z.infer<typeof communityStatusSchema>;

export const dmSettingsSchema = z
  .object({
    enabled: z.boolean(),
    memberToMember: z.boolean(),
    memberToTeam: z.boolean(),
    teamToAnyone: z.boolean(),
    firstMessageIsRequest: z.boolean(),
    groupChats: z.boolean(),
    groupSize: z.number().int().min(1),
  })
  .strict();
export type DmSettings = z.infer<typeof dmSettingsSchema>;

export const dmSettingsDefaults: DmSettings = {
  enabled: true,
  memberToMember: true,
  memberToTeam: true,
  teamToAnyone: true,
  firstMessageIsRequest: true,
  groupChats: true,
  groupSize: 8,
};

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const digestCadenceSchema = z.enum(['daily', 'weekly']);
export type DigestCadence = z.infer<typeof digestCadenceSchema>;

export const digestScheduleSchema = z
  .object({
    cadence: digestCadenceSchema,
    weekday: z
      .number()
      .int()
      .min(0)
      .max(6)
      .describe('The day a weekly digest goes out, 0 is Sunday; a daily digest ignores it'),
    hour: z.number().int().min(0).max(23).describe('The hour of the day it goes out, 0–23'),
    timeZone: z
      .string()
      .refine(isTimeZone, { message: 'must be an IANA time zone' })
      .describe('The IANA time zone the weekday and hour are in, such as `Europe/Madrid`'),
  })
  .strict();
export type DigestSchedule = z.infer<typeof digestScheduleSchema>;

export const communitySettingsSchema = z
  .object({
    dm: dmSettingsSchema,
    digest: digestScheduleSchema.nullable(),
  })
  .strict();
export type CommunitySettings = z.infer<typeof communitySettingsSchema>;

export const communitySettingsDefaults: CommunitySettings = {
  dm: dmSettingsDefaults,
  digest: null,
};

export const communitySchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    type: z.literal('community'),
    title: z.string(),
    slug: z.string(),
    description: z.string(),
    status: communityStatusSchema,
    thumbnailAssetId: idSchema.nullable(),
    settings: communitySettingsSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Community = z.output<typeof communitySchema>;

export const spaceAccessRuleSchema = z.enum(['all_members', 'by_request', 'by_invite']);
export type SpaceAccessRule = z.infer<typeof spaceAccessRuleSchema>;

export const spaceSettingsSchema = z
  .object({
    comments: z.boolean(),
    reactions: z.boolean(),
    requireReview: z.boolean(),
  })
  .strict();
export type SpaceSettings = z.infer<typeof spaceSettingsSchema>;

export const spaceSettingsDefaults: SpaceSettings = {
  comments: true,
  reactions: true,
  requireReview: false,
};

export const spaceSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    communityId: idSchema,
    name: z.string(),
    description: z.string(),
    seq: z.number().int(),
    accessRule: spaceAccessRuleSchema,
    capacity: z.number().int().nullable(),
    settings: spaceSettingsSchema,
    coverAssetId: idSchema.nullable(),
    backgroundAssetId: idSchema.nullable(),
    iconAssetId: idSchema.nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Space = z.output<typeof spaceSchema>;

export const SPACE_IMAGES = ['cover', 'background', 'icon'] as const;
export const spaceImageSchema = z.enum(SPACE_IMAGES);
export type SpaceImage = z.infer<typeof spaceImageSchema>;

export const spaceTopicSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    spaceId: idSchema,
    name: z.string(),
    seq: z.number().int(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type SpaceTopic = z.output<typeof spaceTopicSchema>;

export const spaceLinkSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    spaceId: idSchema,
    contentId: idSchema,
    seq: z.number().int(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type SpaceLink = z.output<typeof spaceLinkSchema>;

export const spaceLinkListItemSchema = spaceLinkSchema
  .extend({
    type: contentTypeSchema,
    title: z.string(),
  })
  .strict();
export type SpaceLinkListItem = z.output<typeof spaceLinkListItemSchema>;

export const spaceAggregateSchema = spaceSchema.extend({
  topics: z.array(spaceTopicSchema),
  links: z.array(spaceLinkListItemSchema),
});
export type SpaceAggregate = z.output<typeof spaceAggregateSchema>;

export const createCommunityInputSchema = z
  .object({
    title: z.string().trim().min(1).max(200).describe('The slug is derived from it'),
    description: z.string().trim().max(5_000).optional().describe('Empty when left out'),
  })
  .strict();
export type CreateCommunityInput = z.infer<typeof createCommunityInputSchema>;

export const patchDmSettingsInputSchema = dmSettingsSchema
  .extend({
    groupSize: z
      .number()
      .int()
      .min(3)
      .max(100)
      .describe('The most people a group chat may hold, its creator included'),
  })
  .partial();
export type PatchDmSettingsInput = z.infer<typeof patchDmSettingsInputSchema>;

export const patchCommunitySettingsInputSchema = patchDmSettingsInputSchema.extend({
  digest: digestScheduleSchema
    .nullable()
    .optional()
    .describe('When the community digest goes out; null stops it'),
});
export type PatchCommunitySettingsInput = z.infer<typeof patchCommunitySettingsInputSchema>;

export const updateCommunityInputSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(5_000).optional(),
    status: communityStatusSchema
      .optional()
      .describe('`published` publishes the community, `draft` unpublishes it'),
    thumbnailAssetId: idSchema.nullable().optional().describe('The cover image; null clears it'),
    settings: patchCommunitySettingsInputSchema
      .optional()
      .describe(
        'The direct-message settings and the digest schedule. Fields left out keep their value',
      ),
  })
  .strict();
export type UpdateCommunityInput = z.infer<typeof updateCommunityInputSchema>;

const spaceAccessRuleInput = spaceAccessRuleSchema.describe(
  '`all_members`: every member of the community opens the space. `by_request`: a member asks and a moderator approves. `by_invite`: a moderator invites or adds the member',
);
const spaceCapacityInput = z
  .number()
  .int()
  .min(0)
  .nullable()
  .describe(
    'The most active members the space takes; null for no limit. An `all_members` space takes none',
  );
const spaceSettingsInput = spaceSettingsSchema
  .partial()
  .describe(
    'The defaults for posts in the space: whether comments and reactions are on, and whether a post waits for review before it is published',
  );

export const createSpaceInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2_000).optional().describe('Empty when left out'),
    accessRule: spaceAccessRuleInput.optional().describe('`all_members` when left out'),
    capacity: spaceCapacityInput.optional(),
    settings: spaceSettingsInput
      .optional()
      .describe('A setting left out takes its default: comments on, reactions on, no review'),
  })
  .strict();
export type CreateSpaceInput = z.infer<typeof createSpaceInputSchema>;

export const updateSpaceInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(2_000).optional(),
    accessRule: spaceAccessRuleInput.optional(),
    capacity: spaceCapacityInput.optional(),
    settings: spaceSettingsInput.optional().describe('Settings left out keep their value'),
    coverAssetId: idSchema.nullable().optional().describe('A ready library image; null clears it'),
    backgroundAssetId: idSchema
      .nullable()
      .optional()
      .describe('A ready library image; null clears it'),
    iconAssetId: idSchema.nullable().optional().describe('A ready library image; null clears it'),
  })
  .strict();
export type UpdateSpaceInput = z.infer<typeof updateSpaceInputSchema>;

export const setSpaceTopicsInputSchema = z
  .object({
    topics: z
      .array(
        z
          .object({
            id: idSchema.optional().describe('Keep an existing topic; omit to add a new one'),
            name: z.string().trim().min(1).max(60),
          })
          .strict(),
      )
      .max(50)
      .describe('The complete list, in order. A topic left out is deleted'),
  })
  .strict();
export type SetSpaceTopicsInput = z.infer<typeof setSpaceTopicsInputSchema>;

export const addSpaceLinkInputSchema = z
  .object({
    contentId: idSchema,
  })
  .strict();
export type AddSpaceLinkInput = z.infer<typeof addSpaceLinkInputSchema>;

export const timeZoneSchema = z
  .string()
  .refine(isTimeZone, { message: 'must be an IANA time zone' })
  .describe('An IANA time zone, such as `Europe/London`');

const httpUrlSchema = z.url({ protocol: /^https?$/ });

export const eventStatusSchema = z.enum(['draft', 'published', 'canceled']);
export type EventStatus = z.infer<typeof eventStatusSchema>;

export const eventTypeSchema = z.enum(['public', 'private']);
export type EventType = z.infer<typeof eventTypeSchema>;

const addressLineSchema = z.string().max(200).nullable();

export const eventAddressSchema = z
  .object({
    line1: addressLineSchema,
    line2: addressLineSchema,
    city: addressLineSchema,
    region: addressLineSchema,
    postalCode: addressLineSchema,
    country: z
      .string()
      .regex(/^[A-Z]{2}$/, 'must be an ISO 3166-1 alpha-2 code')
      .nullable()
      .describe('An ISO 3166-1 alpha-2 code, such as `GB`'),
  })
  .strict();
export type EventAddress = z.infer<typeof eventAddressSchema>;

export const eventVenueSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    address: eventAddressSchema.nullable(),
  })
  .strict();
export type EventVenue = z.infer<typeof eventVenueSchema>;

export const eventOnlineSchema = z
  .object({
    url: httpUrlSchema.describe('The meeting link, `http` or `https`'),
    details: z.string().max(1_000).nullable().describe('Such as a passcode or a dial-in number'),
  })
  .strict();
export type EventOnline = z.infer<typeof eventOnlineSchema>;

export const eventLocationSchema = z
  .object({
    venue: eventVenueSchema.nullable().describe('Where the event takes place in person'),
    online: eventOnlineSchema.nullable().describe('How to join online'),
  })
  .strict();
export type EventLocation = z.infer<typeof eventLocationSchema>;

export const eventLocationDefaults: EventLocation = { venue: null, online: null };

export const eventRecordingSchema = z
  .object({
    url: httpUrlSchema.describe('Where the recording is, `http` or `https`'),
    details: z.string().max(1_000).nullable().describe('Such as a passcode'),
  })
  .strict();
export type EventRecording = z.infer<typeof eventRecordingSchema>;

export const eventSettingsSchema = z
  .object({
    type: eventTypeSchema.describe(
      '`public`: members register themselves. `private`: by grant only',
    ),
    capacity: z
      .number()
      .int()
      .min(1)
      .nullable()
      .describe('The most attendees the event takes; null means no limit'),
    notifications: z.boolean().describe('When false, no notifications are sent for the event'),
    replay: z.boolean().describe('When true, attendees get the recording after the end'),
  })
  .strict();
export type EventSettings = z.infer<typeof eventSettingsSchema>;

export const eventSettingsDefaults: EventSettings = {
  type: 'public',
  capacity: null,
  notifications: true,
  replay: true,
};

export const eventSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    type: z.literal('event'),
    title: z.string(),
    description: z.string(),
    thumbnailAssetId: idSchema.nullable(),
    status: eventStatusSchema,
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    timeZone: z.string(),
    location: eventLocationSchema,
    recording: eventRecordingSchema.nullable(),
    settings: eventSettingsSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Event = z.output<typeof eventSchema>;

export const eventAssetSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    eventId: idSchema,
    assetId: idSchema,
    seq: z.number().int(),
    displayName: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type EventAsset = z.output<typeof eventAssetSchema>;

export const eventFileSchema = eventAssetSchema
  .extend({
    filename: z.string(),
    contentType: z.string(),
    size: z.number().int().min(0),
    url: z.string(),
  })
  .strict();
export type EventFile = z.output<typeof eventFileSchema>;

export const eventSortSchema = z.enum(['startsAt', '-startsAt', 'title', '-title']);
export type EventSort = z.infer<typeof eventSortSchema>;

export const createEventInputSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    description: z.string().max(5_000).optional(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    timeZone: timeZoneSchema,
    location: eventLocationSchema.optional(),
    settings: eventSettingsSchema.partial().optional(),
  })
  .strict();
export type CreateEventInput = z.infer<typeof createEventInputSchema>;

export const updateEventInputSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(5_000).optional(),
    startsAt: z.coerce.date().optional(),
    endsAt: z.coerce.date().optional(),
    timeZone: timeZoneSchema.optional(),
    location: eventLocationSchema.optional(),
    thumbnailAssetId: idSchema.nullable().optional(),
    recording: eventRecordingSchema.nullable().optional(),
    status: eventStatusSchema.extract(['draft', 'published']).optional(),
    settings: eventSettingsSchema.partial().optional(),
  })
  .strict();
export type UpdateEventInput = z.infer<typeof updateEventInputSchema>;

export const addEventAssetInputSchema = z
  .object({
    assetId: idSchema,
    displayName: z.string().optional(),
  })
  .strict();
export type AddEventAssetInput = z.infer<typeof addEventAssetInputSchema>;

export const reorderEventAssetsInputSchema = z
  .object({
    assetIds: z.array(idSchema).max(500),
  })
  .strict();
export type ReorderEventAssetsInput = z.infer<typeof reorderEventAssetsInputSchema>;

export const eventLeadSchema = z.enum(['1d', '1h']);
export type EventLead = z.infer<typeof eventLeadSchema>;

export const eventAttendeeSourceSchema = z.enum(['self', 'manual', 'automation', 'bundle']);
export type EventAttendeeSource = z.infer<typeof eventAttendeeSourceSchema>;

export const eventAttendeeSchema = z
  .object({
    orgUserId: idSchema.describe('The person who attends.'),
    name: z
      .string()
      .describe(
        "The display name the person set, else their first and last name, else `A member`. For an invited person, the first and last name on the organization's own invite, else `A member`.",
      ),
    email: z
      .string()
      .nullable()
      .describe(
        "The person's email. For an invited person, the email on the organization's own invite, or null when that invite is gone.",
      ),
    avatarUrl: z
      .string()
      .nullable()
      .describe(
        'The public URL of the profile photo the person set in this organization. Null for an invited person and when no photo is set.',
      ),
    source: eventAttendeeSourceSchema.describe(
      'How they got their place. From their grant to the event itself: `self` registered themselves, `automation` a workflow granted it, `manual` anything else. `bundle`: they attend only through a grant to a bundle that holds the event.',
    ),
    grantedAt: z.coerce
      .date()
      .describe(
        'When their grant to the event was made; for `bundle`, when the earliest bundle grant that opens it was made.',
      ),
  })
  .strict();
export type EventAttendee = z.output<typeof eventAttendeeSchema>;

export const eventAttendeeFaceSchema = eventAttendeeSchema.pick({
  orgUserId: true,
  name: true,
  avatarUrl: true,
});
export type EventAttendeeFace = z.output<typeof eventAttendeeFaceSchema>;

export const eventAnalyticsSchema = z
  .object({
    eventId: idSchema,
    attendees: z
      .number()
      .int()
      .min(0)
      .describe(
        'People who can open the event now, through an active grant to it or to a bundle that holds it. Each person counts once.',
      ),
    bySource: z
      .object({
        self: z.number().int().min(0).describe('Registered themselves.'),
        manual: z
          .number()
          .int()
          .min(0)
          .describe(
            'Hold a grant to the event that is neither `self` nor `automation`, such as one staff or an integration made.',
          ),
        automation: z.number().int().min(0).describe('Were granted the event by a workflow.'),
        bundle: z
          .number()
          .int()
          .min(0)
          .describe('Attend only through a grant to a bundle that holds the event.'),
      })
      .strict()
      .describe(
        'The attendees by how they got their place, read as `source` on the attendee list. The four add up to `attendees`.',
      ),
    revoked: z
      .number()
      .int()
      .min(0)
      .describe('Grants to the event itself that are revoked now. Bundle grants are not counted.'),
    grantsOverTime: z
      .array(
        z
          .object({
            date: z.string().describe('A calendar day in UTC, as `YYYY-MM-DD`.'),
            count: z.number().int().min(1).describe('The grants made on that day.'),
          })
          .strict(),
      )
      .describe(
        'The active grants to the event itself that were made before it starts, per day they were made or last made active again, oldest first. Days without a grant are left out, and bundle grants are not counted.',
      ),
  })
  .strict();
export type EventAnalytics = z.output<typeof eventAnalyticsSchema>;
