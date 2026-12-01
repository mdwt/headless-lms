import { z } from 'zod';
import {
  apnsEnvironmentSchema,
  deviceDetailSchema,
  deviceListItemSchema,
  pushProviderSchema,
} from '@headless-lms/core/schemas';

export const DeviceListItem = deviceListItemSchema;
export type DeviceListItem = z.infer<typeof DeviceListItem>;

export const DeviceDetail = deviceDetailSchema;
export type DeviceDetail = z.infer<typeof DeviceDetail>;

export const DeviceList = z.array(DeviceListItem);

export const DeviceIdParam = z.object({
  deviceId: z.string().describe('The id of one of your devices.'),
});

export const RegisterDevice = z
  .object({
    provider: pushProviderSchema.describe(
      'The push service: `apns` for iOS, `fcm` for Android, `webpush` for a browser.',
    ),
    token: z
      .string()
      .min(1)
      .max(4096)
      .describe('The APNs device token, the FCM registration token, or the Web Push endpoint URL'),
    keys: z
      .object({
        p256dh: z.string().min(1).max(512).describe('The `p256dh` key of the push subscription.'),
        auth: z.string().min(1).max(512).describe('The `auth` secret of the push subscription.'),
      })
      .strict()
      .optional()
      .describe('The Web Push subscription keys; webpush only'),
    appId: z
      .string()
      .min(1)
      .max(255)
      .optional()
      .describe('The iOS bundle id or Android package name'),
    environment: apnsEnvironmentSchema
      .optional()
      .describe('The APNs environment the token belongs to; apns only'),
  })
  .strict();

export const PushConfigView = z.object({
  vapidPublicKey: z
    .string()
    .nullable()
    .describe(
      'The `applicationServerKey` for `pushManager.subscribe`. Null when Web Push is not configured.',
    ),
});
