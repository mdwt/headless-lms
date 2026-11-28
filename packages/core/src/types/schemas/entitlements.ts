import { z } from 'zod';
import { contentTypeSchema, eventAttendeeSourceSchema } from './content.js';
import { personSchema } from './person.js';
import { idSchema, sortSchema } from './shared.js';

export const entitlementStatusSchema = z.enum(['active', 'revoked']);
export type EntitlementStatus = z.infer<typeof entitlementStatusSchema>;

export const entitlementSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    orgUserId: idSchema,
    bundleId: idSchema.nullable(),
    contentId: idSchema.nullable(),
    status: entitlementStatusSchema,
    source: z.string(),
    grantedAt: z.coerce.date(),
    expiresAt: z.coerce.date().nullable(),
    revokedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Entitlement = z.output<typeof entitlementSchema>;
export type EntitlementInput = z.input<typeof entitlementSchema>;

export const entitlementTargetSchema = z
  .object({
    type: z.enum([...contentTypeSchema.options, 'bundle']),
    id: idSchema,
    title: z
      .string()
      .nullable()
      .describe('Null when the caller cannot read the product or bundle.'),
  })
  .strict();
export type EntitlementTarget = z.output<typeof entitlementTargetSchema>;

export const entitlementListItemSchema = entitlementSchema
  .extend({
    person: personSchema.describe(
      'The holder. Name and email are null without `people:read`, or `progress:read` on the course.',
    ),
    target: entitlementTargetSchema,
  })
  .strict();
export type EntitlementListItem = z.output<typeof entitlementListItemSchema>;

export const entitlementSortSchema = sortSchema([
  'grantedAt',
  'expiresAt',
  'status',
  'source',
  'name',
  'email',
  'title',
]);
export type EntitlementSort = z.infer<typeof entitlementSortSchema>;

export const entitlementsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: entitlementSortSchema.optional(),
    status: z.array(z.enum(['active', 'expired', 'revoked'])).optional(),
    source: z.array(z.string()).optional(),
    orgUserId: idSchema.optional(),
    contentId: idSchema.optional(),
    bundleId: idSchema.optional(),
    type: contentTypeSchema.optional(),
  })
  .strict();
export type EntitlementsQuery = z.infer<typeof entitlementsQuerySchema>;

/** A grant targets exactly one of: a bundle or a single content item. */
export const grantEntitlementInputSchema = z
  .object({
    orgUserId: idSchema,
    contentId: idSchema.nullish(),
    bundleId: idSchema.nullish(),
    expiresAt: z.coerce.date().nullable(),
    contentType: contentTypeSchema
      .optional()
      .describe('When set, a contentId of another type is not found'),
  })
  .strict()
  .refine((v) => (v.contentId != null) !== (v.bundleId != null), {
    message: 'Provide exactly one of contentId or bundleId',
  })
  .refine((v) => v.contentType === undefined || v.contentId != null, {
    message: 'contentType applies to a contentId only',
  });
export type GrantEntitlementInput = z.output<typeof grantEntitlementInputSchema>;

export const grantSourceSchema = eventAttendeeSourceSchema.exclude(['bundle']);
export type GrantSource = z.infer<typeof grantSourceSchema>;

export const spaceMemberStatusSchema = z.enum(['requested', 'invited', 'active', 'revoked']);
export type SpaceMemberStatus = z.infer<typeof spaceMemberStatusSchema>;

export const spaceMemberSourceSchema = z.enum(['request', 'invite', 'manual']);
export type SpaceMemberSource = z.infer<typeof spaceMemberSourceSchema>;

export const spaceMemberSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    communityId: idSchema,
    spaceId: idSchema,
    orgUserId: idSchema,
    status: spaceMemberStatusSchema,
    source: spaceMemberSourceSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type SpaceMember = z.output<typeof spaceMemberSchema>;

export const spaceMemberSortSchema = sortSchema(['name', 'email', 'createdAt', 'status']);
export type SpaceMemberSort = z.infer<typeof spaceMemberSortSchema>;

export const memberSpaceMemberSortSchema = sortSchema(['name', 'createdAt', 'status']);
export type MemberSpaceMemberSort = z.infer<typeof memberSpaceMemberSortSchema>;
