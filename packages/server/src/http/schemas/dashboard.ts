// Dashboard / overview resource schemas.
import {
  contentTypeSchema,
  entitlementSchema,
  idSchema,
  personSchema,
} from '@headless-lms/core/schemas';
import {
  ENTITLEMENT_OVERVIEW_SORTS,
  type EntitlementOverviewRow as DomainEntitlementOverviewRow,
} from '@headless-lms/core/reporting/admin';
import { z } from 'zod';
import { anyOf, ListQuery, paginated, sortSchema, type Matches } from './shared.js';

export const OverviewStats = z.object({
  publishedCourses: z.number().int(),
  draftCourses: z.number().int(),
  activeStudents: z.number().int(),
  expiringSoon: z.number().int(),
  upcomingEvents: z.number().int().describe('Published events that have not ended'),
});
export type OverviewStats = z.infer<typeof OverviewStats>;

export const EnrollmentPoint = z.object({
  date: z.string(),
  count: z.number().int(),
});
export type EnrollmentPoint = z.infer<typeof EnrollmentPoint>;

export const EnrollmentSeries = z.array(EnrollmentPoint);
export type EnrollmentSeries = z.infer<typeof EnrollmentSeries>;

export const EnrollmentSeriesQuery = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});
export type EnrollmentSeriesQuery = z.infer<typeof EnrollmentSeriesQuery>;

const EntitlementTarget = z
  .object({
    type: z.enum([...contentTypeSchema.options, 'bundle']),
    id: idSchema,
    title: z
      .string()
      .nullable()
      .describe('Null when the caller cannot read the product or bundle.'),
  })
  .strict();

export const EntitlementOverviewRow = entitlementSchema
  .extend({
    person: personSchema.describe(
      "The holder. An invited holder shows only the email of the organization's invite.",
    ),
    target: EntitlementTarget.describe('What the grant opens.'),
  })
  .strict();
type _EntitlementOverviewRowMatches = Matches<
  DomainEntitlementOverviewRow,
  z.infer<typeof EntitlementOverviewRow>
> &
  Matches<z.infer<typeof EntitlementOverviewRow>, DomainEntitlementOverviewRow>;

export const EntitlementsOverviewQuery = ListQuery.extend({
  sort: sortSchema(ENTITLEMENT_OVERVIEW_SORTS)
    .optional()
    .describe(
      'Sort field, `-` for descending. Defaults to `-grantedAt`. `name` and `email` sort the holder, people without a name last; `title` sorts what the grant opens, products the caller cannot read last.',
    ),
  status: anyOf(z.enum(['active', 'expired', 'revoked']))
    .optional()
    .describe('Repeat the parameter for several, e.g. `status=active&status=expired`'),
  source: anyOf(z.string().min(1).max(100))
    .optional()
    .describe('Repeat the parameter for several, e.g. `source=manual&source=import`'),
  orgUserId: z.string().optional().describe("Only this person's grants."),
  contentId: z
    .string()
    .optional()
    .describe(
      'Only the grants made directly to this product. A grant to a bundle names `bundleId`.',
    ),
  bundleId: z.string().optional().describe('Only the grants to this bundle.'),
  type: contentTypeSchema
    .optional()
    .describe('Only the grants made directly to this kind of product.'),
});
export type EntitlementsOverviewQuery = z.infer<typeof EntitlementsOverviewQuery>;

export const EntitlementsOverviewPage = paginated(EntitlementOverviewRow);
