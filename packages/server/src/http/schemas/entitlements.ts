// Entitlements resource schemas. An entitlement is a student's access grant to
// a piece of content — generic over content types (course today) — its
// validity + source. Distinct from payment and from completion.
import { z } from 'zod';
import {
  contentTypeSchema,
  entitlementListItemSchema,
  entitlementSchema,
  entitlementSortSchema,
  idSchema,
} from '@headless-lms/core/schemas';
import { anyOf, DateTimeInput, ListQuery, paginated } from './shared.js';

export const EntitlementStatus = z.enum(['active', 'expired', 'revoked']);
export type EntitlementStatus = z.infer<typeof EntitlementStatus>;

export const ContentType = contentTypeSchema;
export type ContentType = z.infer<typeof ContentType>;

/** Reference to the granted content: identity + display name (join-derived).
 *  The full content object lives on its own resource. */
export const ContentRef = z.object({
  id: z.string(),
  type: ContentType,
  title: z.string(),
});
export type ContentRef = z.infer<typeof ContentRef>;

export const Entitlement = entitlementSchema;
export type Entitlement = z.infer<typeof Entitlement>;

export const EntitlementsQuery = ListQuery.extend({
  sort: entitlementSortSchema
    .optional()
    .describe(
      'Sort field, `-` for descending. Defaults to `-grantedAt`. `name` and `email` sort the holder, people without a name last; `title` sorts what the grant opens, products the caller cannot read last.',
    ),
  status: anyOf(EntitlementStatus)
    .optional()
    .describe('Repeat the parameter for several, e.g. `status=active&status=expired`'),
  source: anyOf(z.string().min(1).max(100))
    .optional()
    .describe('Repeat the parameter for several, e.g. `source=manual&source=import`'),
  /** Scope to a single student (used by the student detail view). */
  orgUserId: z.string().optional(),
  /** Scope to a single piece of content. */
  contentId: z.string().optional(),
  /** Scope to one content type. */
  type: ContentType.optional(),
});
export type EntitlementsQuery = z.infer<typeof EntitlementsQuery>;

export const EntitlementListItem = entitlementListItemSchema;
export type EntitlementListItem = z.infer<typeof EntitlementListItem>;

export const EntitlementsPage = paginated(EntitlementListItem);
export type EntitlementsPage = z.infer<typeof EntitlementsPage>;

/** A grant targets exactly one of: a single content item or a bundle. */
export const GrantEntitlement = z
  .object({
    orgUserId: idSchema,
    contentId: idSchema.nullish(),
    bundleId: idSchema.nullish(),
    expiresAt: DateTimeInput.nullable().describe('When access ends; null never expires'),
  })
  .refine((v) => (v.contentId != null) !== (v.bundleId != null), {
    message: 'Provide exactly one of contentId or bundleId',
  });
export type GrantEntitlement = z.infer<typeof GrantEntitlement>;

export const RevokeEntitlement = z
  .object({
    orgUserId: idSchema,
    contentId: idSchema.nullish(),
    bundleId: idSchema.nullish(),
  })
  .refine((v) => (v.contentId != null) !== (v.bundleId != null), {
    message: 'Provide exactly one of contentId or bundleId',
  });
export type RevokeEntitlement = z.infer<typeof RevokeEntitlement>;
