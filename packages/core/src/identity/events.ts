import { z } from 'zod';
import { idSchema, userProfileSchema, userSchema } from '../types/schemas/index.js';
import { defineEvent, type EventOf, type EventOfValues } from '../shared/ports.js';

const publicUser = userSchema
  .pick({
    id: true,
    email: true,
    firstName: true,
    lastName: true,
    createdAt: true,
    updatedAt: true,
  })
  .strip();

const publicProfile = userProfileSchema
  .pick({
    userId: true,
    displayName: true,
    headline: true,
    bio: true,
    createdAt: true,
    updatedAt: true,
  })
  .strip();

const notificationSettingsUpdated = z
  .object({
    userId: idSchema,
    communityId: idSchema.nullable(),
    changes: z.array(
      z
        .object({
          category: z.string(),
          channel: z.string(),
          spaceId: idSchema.nullable(),
          enabled: z.boolean().nullable(),
        })
        .strict(),
    ),
  })
  .strict();

const deviceRegistered = z
  .object({
    id: idSchema,
    userId: idSchema,
    provider: z.enum(['apns', 'fcm', 'webpush']),
    appId: z.string().nullable(),
    environment: z.enum(['production', 'sandbox']).nullable(),
  })
  .strict();

const devicesRemoved = z
  .object({
    userId: idSchema.nullable(),
    deviceIds: z.array(idSchema),
  })
  .strict();

export const identityEvents = {
  userCreated: defineEvent({
    type: 'identity.user.created',
    version: 1,
    data: userSchema,
    publicData: publicUser,
  }),
  userUpdated: defineEvent({
    type: 'identity.user.updated',
    version: 1,
    data: userSchema,
    publicData: publicUser,
  }),
  userDeleted: defineEvent({
    type: 'identity.user.deleted',
    version: 1,
    data: userSchema,
  }),
  profileUpdated: defineEvent({
    type: 'identity.profile.updated',
    version: 1,
    data: userProfileSchema,
    publicData: publicProfile,
  }),
  notificationSettingsUpdated: defineEvent({
    type: 'identity.notification_settings.updated',
    version: 1,
    data: notificationSettingsUpdated,
  }),
  deviceRegistered: defineEvent({
    type: 'identity.device.registered',
    version: 1,
    data: deviceRegistered,
  }),
  devicesRemoved: defineEvent({
    type: 'identity.devices.removed',
    version: 1,
    data: devicesRemoved,
  }),
};

export type UserCreated = EventOf<typeof identityEvents.userCreated>;
export type UserUpdated = EventOf<typeof identityEvents.userUpdated>;
export type UserDeleted = EventOf<typeof identityEvents.userDeleted>;
export type ProfileUpdated = EventOf<typeof identityEvents.profileUpdated>;
export type NotificationSettingsUpdated = EventOf<
  typeof identityEvents.notificationSettingsUpdated
>;
export type DeviceRegistered = EventOf<typeof identityEvents.deviceRegistered>;
export type DevicesRemoved = EventOf<typeof identityEvents.devicesRemoved>;
export type IdentityEvent = EventOfValues<typeof identityEvents>;
