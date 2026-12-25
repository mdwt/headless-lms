// Entitlements resource schemas. An entitlement is a student's access grant to
// a piece of content — generic over content types (course today) — its
// validity + source. Distinct from payment and from completion.
import { z } from 'zod';
import type {
  EnrollmentSeriesQuery as DomainEnrollmentSeriesQuery,
  EntitlementsQuery as DomainEntitlementsQuery,
} from '@headless-lms/core/types';
import {
  contentTypeSchema,
  enrollmentPointSchema,
  entitlementDetailSchema,
  entitlementListItemSchema,
  entitlementSortSchema,
  grantStatusSchema,
  idSchema,
} from '@headless-lms/core/schemas';
import {
  DateTimeInput,
  ListQuery,
  manyOf,
  paginated,
  queryNumber,
  type Matches,
} from './shared.js';

export const GrantStatus = grantStatusSchema;
export type GrantStatus = z.infer<typeof GrantStatus>;

export const ContentType = contentTypeSchema;
export type ContentType = z.infer<typeof ContentType>;

export const Entitlement = entitlementDetailSchema;
export type Entitlement = z.infer<typeof Entitlement>;

export const EntitlementsQuery = ListQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      "Keeps grants whose holder's first name, last name, full name or email, or the title of what the grant is to, contains this text, ignoring case. An invited holder matches only on the email of the organization's invite.",
    ),
  sort: entitlementSortSchema
    .optional()
    .describe(
      "Sort key, with `-` in front for descending; `-grantedAt` when absent. `grantedAt`: when the grant was made. `expiresAt`: when it ends; grants that never expire come last ascending and first descending. `status`: `active`, `expired`, `revoked`. `source`: the source text. `firstName`, `lastName`, `email`: the holder, grants whose holder has none last. `contentTitle`: the title of what the grant is to, a bundle's name included.",
    ),
  status: manyOf(GrantStatus)
    .optional()
    .describe(
      'Keeps grants with one of these statuses as they read now: `active`, `expired` or `revoked`. Repeat the parameter or separate the values with commas.',
    ),
  source: manyOf(z.string().max(100))
    .optional()
    .describe(
      'Keeps grants with exactly one of these sources, such as `manual`, `self` or `automation`. Repeat the parameter or separate the values with commas.',
    ),
  orgUserId: idSchema.optional().describe('Keeps the grants made to this person.'),
  contentId: idSchema
    .optional()
    .describe(
      'Keeps the grants made to this content item. Grants to a bundle that holds it are not included.',
    ),
  bundleId: idSchema.optional().describe('Keeps the grants made to this bundle.'),
  type: ContentType.optional().describe(
    'Keeps the grants made to a content item of this type. Grants to a bundle are not included.',
  ),
  expiresBefore: DateTimeInput.optional().describe(
    'Keeps the grants that end at or before this time. Grants that never expire are left out.',
  ),
}).strict();
export type EntitlementsQuery = z.infer<typeof EntitlementsQuery>;
type _EntitlementsQueryMatches = Matches<DomainEntitlementsQuery, EntitlementsQuery>;

export const EntitlementListItem = entitlementListItemSchema;
export type EntitlementListItem = z.infer<typeof EntitlementListItem>;

export const EntitlementsPage = paginated(EntitlementListItem);
export type EntitlementsPage = z.infer<typeof EntitlementsPage>;

export const EnrollmentPoint = enrollmentPointSchema;
export type EnrollmentPoint = z.infer<typeof EnrollmentPoint>;

export const EnrollmentSeries = z.array(EnrollmentPoint);
export type EnrollmentSeries = z.infer<typeof EnrollmentSeries>;

export const EnrollmentSeriesQuery = z.strictObject({
  days: queryNumber(z.number().int().min(1).max(365).default(30)).describe(
    'How many days the series covers, ending today in UTC. 30 when absent.',
  ),
  contentId: idSchema
    .optional()
    .describe(
      'A course, download, community or event. Counts only the grants that open it: grants to it, and grants to a bundle that holds it now.',
    ),
});
export type EnrollmentSeriesQuery = z.infer<typeof EnrollmentSeriesQuery>;
type _EnrollmentSeriesQueryMatches = Matches<DomainEnrollmentSeriesQuery, EnrollmentSeriesQuery>;

/** A grant targets exactly one of: a single content item or a bundle. */
export const GrantEntitlement = z
  .object({
    orgUserId: idSchema.describe(
      "The person the grant is made to. The caller's own id registers them for an event.",
    ),
    contentId: idSchema
      .nullish()
      .describe('The course, download, community or event to grant. Leave out to grant a bundle.'),
    bundleId: idSchema
      .nullish()
      .describe('The bundle to grant. Leave out to grant a content item.'),
    expiresAt: DateTimeInput.nullable()
      .refine((value) => value === null || value.getTime() > Date.now(), {
        message: 'expiresAt must be in the future',
      })
      .describe(
        'When access ends; null never expires. A time in the past is rejected. Not used when a person registers themselves for an event.',
      ),
  })
  .strict()
  .refine((v) => (v.contentId != null) !== (v.bundleId != null), {
    message: 'Provide exactly one of contentId or bundleId',
  });
export type GrantEntitlement = z.infer<typeof GrantEntitlement>;

export const RevokeEntitlement = z
  .object({
    orgUserId: idSchema.describe('The person whose grant is revoked.'),
    contentId: idSchema
      .nullish()
      .describe('The content item the grant is to. Leave out for a grant to a bundle.'),
    bundleId: idSchema
      .nullish()
      .describe('The bundle the grant is to. Leave out for a grant to a content item.'),
  })
  .strict()
  .refine((v) => (v.contentId != null) !== (v.bundleId != null), {
    message: 'Provide exactly one of contentId or bundleId',
  });
export type RevokeEntitlement = z.infer<typeof RevokeEntitlement>;
