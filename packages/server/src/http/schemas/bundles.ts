// Bundles resource schemas — a named grouping of content items. The Fastify
// routes validate requests/responses against these, the OpenAPI spec is built
// from them, and the frontend SDK is generated off that spec.
import { z } from 'zod';
import type { ListBundlesQuery as DomainListBundlesQuery } from '@headless-lms/core/types';
import {
  bundleDetailSchema,
  bundleListItemSchema,
  bundleSortSchema,
  idSchema,
} from '@headless-lms/core/schemas';
import { ListQuery, paginated, type Matches } from './shared.js';

export const BundleListItem = bundleListItemSchema;
export type BundleListItem = z.infer<typeof BundleListItem>;

export const BundleDetail = bundleDetailSchema;
export type BundleDetail = z.infer<typeof BundleDetail>;

export const CreateBundle = z
  .object({
    name: z.string().trim().min(1).max(200),
    contentIds: z
      .array(idSchema)
      .max(500)
      .optional()
      .describe('The courses, downloads, communities and events the bundle starts with.'),
  })
  .strict();
export type CreateBundle = z.infer<typeof CreateBundle>;

export const UpdateBundle = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type UpdateBundle = z.infer<typeof UpdateBundle>;

export const BundlesQuery = ListQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('Keeps bundles whose name contains this text, ignoring case.'),
  sort: bundleSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `-createdAt` when absent. `name` sorts by the name ignoring case, `createdAt` and `updatedAt` by that date.',
    ),
});
export type BundlesQuery = z.infer<typeof BundlesQuery>;
type _BundlesQueryMatches = Matches<DomainListBundlesQuery, BundlesQuery>;

export const BundlesPage = paginated(BundleListItem);
export type BundlesPage = z.infer<typeof BundlesPage>;

export const AddBundleItem = z
  .object({
    contentId: idSchema.describe('A course, download, community or event of the organization.'),
  })
  .strict();
export type AddBundleItem = z.infer<typeof AddBundleItem>;

export const BundleIdParam = z.object({ bundleId: z.string().describe('The bundle id.') });
export type BundleIdParam = z.infer<typeof BundleIdParam>;

export const BundleItemParams = z.object({
  bundleId: z.string().describe('The bundle id.'),
  contentId: idSchema.describe('The id of the content item in the bundle.'),
});
export type BundleItemParams = z.infer<typeof BundleItemParams>;
