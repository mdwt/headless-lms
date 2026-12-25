import { z } from 'zod';
import { idSchema, emailSchema, jsonValueSchema } from './shared.js';

export const userSchema = z
  .object({
    id: idSchema,
    externalId: idSchema.nullable(),
    email: emailSchema,
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type User = z.output<typeof userSchema>;
export type UserInput = z.input<typeof userSchema>;

export const createUserInputSchema = z
  .object({
    id: idSchema.optional(),
    externalId: idSchema.optional(),
    email: emailSchema,
    firstName: z.string().optional(),
    lastName: z.string().optional(),
  })
  .strict();
export type CreateUserInput = z.infer<typeof createUserInputSchema>;

export const provisionUserInputSchema = z
  .object({
    email: emailSchema,
    firstName: z.string().optional(),
    lastName: z.string().optional(),
  })
  .strict();
export type ProvisionUserInput = z.infer<typeof provisionUserInputSchema>;

export const updateUserInputSchema = z
  .object({
    externalId: idSchema.optional(),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    email: emailSchema.optional(),
  })
  .strict();
export type UpdateUserInput = z.infer<typeof updateUserInputSchema>;

export const userProfileSchema = z
  .object({
    userId: idSchema,
    displayName: z.string().nullable(),
    headline: z.string().nullable(),
    bio: z.string().nullable(),
    imageAssetOrgId: idSchema.nullable(),
    imageAssetId: idSchema.nullable(),
    extra: jsonValueSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type UserProfile = z.output<typeof userProfileSchema>;

export const profileDetailSchema = z
  .object({
    userId: idSchema.describe(
      'The person the profile belongs to. A person has one profile across the organizations they are in.',
    ),
    displayName: z.string().nullable().describe('Null when not set.'),
    headline: z.string().nullable().describe('Null when not set.'),
    bio: z.string().nullable().describe('Null when not set.'),
    imageAssetId: idSchema
      .nullable()
      .describe(
        'The asset of the profile photo. Null when no photo is set and when the photo was uploaded in another organization.',
      ),
    imageUrl: z
      .string()
      .nullable()
      .describe('The public URL of the profile photo. Null when `imageAssetId` is.'),
    extra: jsonValueSchema.describe(
      'Free-form JSON the client keeps on the profile. An empty object until something is saved.',
    ),
    createdAt: z.coerce
      .date()
      .nullable()
      .describe('When the profile was first saved. Null before that.'),
    updatedAt: z.coerce
      .date()
      .nullable()
      .describe('When the profile was last saved. Null before the first save.'),
  })
  .strict();
export type ProfileDetail = z.infer<typeof profileDetailSchema>;

export const pushProviderSchema = z.enum(['apns', 'fcm', 'webpush']);

export const apnsEnvironmentSchema = z.enum(['production', 'sandbox']);

export const deviceListItemSchema = z
  .object({
    id: idSchema,
    provider: pushProviderSchema.describe(
      'The push service the device registered with: `apns` for iOS, `fcm` for Android, `webpush` for a browser.',
    ),
    token: z
      .string()
      .describe('The APNs device token, the FCM registration token, or the Web Push endpoint URL.'),
    p256dh: z
      .string()
      .nullable()
      .describe('The Web Push subscription key of the browser. Null for `apns` and `fcm`.'),
    auth: z
      .string()
      .nullable()
      .describe('The Web Push authentication secret of the browser. Null for `apns` and `fcm`.'),
    appId: z
      .string()
      .nullable()
      .describe(
        'The iOS bundle id or Android package name it registered with. Null when none was sent.',
      ),
    environment: apnsEnvironmentSchema
      .nullable()
      .describe(
        'The APNs environment of an `apns` device. Null for other providers and when not sent.',
      ),
    lastSeenAt: z.coerce
      .date()
      .describe(
        'When the device last registered. A device not seen for 30 days receives no push until it registers again.',
      ),
  })
  .strict();
export type DeviceListItem = z.infer<typeof deviceListItemSchema>;

export const deviceDetailSchema = deviceListItemSchema;
export type DeviceDetail = z.infer<typeof deviceDetailSchema>;
