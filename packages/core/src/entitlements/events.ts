import { z } from 'zod';
import { entitlementSchema, idSchema, spaceMemberSchema } from '../types/schemas/index.js';
import { defineEvent, type EventOf, type EventOfValues } from '../shared/ports.js';

const eventEntitlement = entitlementSchema
  .extend({ revokedAt: z.coerce.date().nullable().default(null) })
  .strict();

const publicEntitlement = eventEntitlement
  .pick({
    orgId: true,
    id: true,
    orgUserId: true,
    bundleId: true,
    contentId: true,
    status: true,
    source: true,
    grantedAt: true,
    expiresAt: true,
    revokedAt: true,
    createdAt: true,
    updatedAt: true,
  })
  .strip();

const endingSoonSchema = eventEntitlement.extend({ communityId: idSchema }).strict();
const publicEndingSoon = publicEntitlement.extend({ communityId: idSchema }).strip();

export const entitlementEvents = {
  entitlementCreated: defineEvent({
    type: 'entitlement.created',
    version: 1,
    data: eventEntitlement,
    publicData: publicEntitlement,
  }),
  entitlementUpdated: defineEvent({
    type: 'entitlement.updated',
    version: 1,
    data: eventEntitlement,
    publicData: publicEntitlement,
  }),
  entitlementDeleted: defineEvent({
    type: 'entitlement.deleted',
    version: 1,
    data: eventEntitlement,
    publicData: publicEntitlement,
  }),
  entitlementExpired: defineEvent({
    type: 'entitlement.expired',
    version: 1,
    data: eventEntitlement,
    publicData: publicEntitlement,
  }),
  entitlementEndingSoon: defineEvent({
    type: 'entitlement.ending_soon',
    version: 1,
    data: endingSoonSchema,
    publicData: publicEndingSoon,
  }),
  spaceMemberCreated: defineEvent({
    type: 'entitlement.space_member.created',
    version: 1,
    data: spaceMemberSchema,
    publicData: spaceMemberSchema,
  }),
  spaceMemberUpdated: defineEvent({
    type: 'entitlement.space_member.updated',
    version: 1,
    data: spaceMemberSchema,
    publicData: spaceMemberSchema,
  }),
  spaceMemberDeleted: defineEvent({
    type: 'entitlement.space_member.deleted',
    version: 1,
    data: spaceMemberSchema,
    publicData: spaceMemberSchema,
  }),
};

export type EntitlementCreated = EventOf<typeof entitlementEvents.entitlementCreated>;
export type EntitlementUpdated = EventOf<typeof entitlementEvents.entitlementUpdated>;
export type EntitlementDeleted = EventOf<typeof entitlementEvents.entitlementDeleted>;
export type EntitlementExpired = EventOf<typeof entitlementEvents.entitlementExpired>;
export type EntitlementEndingSoon = EventOf<typeof entitlementEvents.entitlementEndingSoon>;
export type SpaceMemberCreated = EventOf<typeof entitlementEvents.spaceMemberCreated>;
export type SpaceMemberUpdated = EventOf<typeof entitlementEvents.spaceMemberUpdated>;
export type SpaceMemberDeleted = EventOf<typeof entitlementEvents.spaceMemberDeleted>;
export type EntitlementEvent = EventOfValues<typeof entitlementEvents>;
