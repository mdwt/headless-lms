import { z } from 'zod';
import { emailSchema } from '@headless-lms/core/schemas';
import { ApiKeyName, CreatedApiKey } from './access.js';
import { Organization } from './organizations.js';

const NotificationEmail = emailSchema
  .nullable()
  .describe(
    "Where the platform account's notification emails for this organization are sent, such as a post awaiting review or a flagged message. Null sends none.",
  );

export const CreatePlatformOrganization = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z
    .string()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9-]+$/, 'Use lowercase letters, numbers, and hyphens only')
    .optional()
    .describe('Unique. Left out, one is generated from the name.'),
  metadata: z
    .record(z.string().min(1).max(40), z.string().max(500))
    .refine((metadata) => Object.keys(metadata).length <= 50, 'At most 50 metadata keys')
    .optional()
    .describe('Key-value pairs stored with the organization'),
  notificationEmail: NotificationEmail.optional(),
});

export const UpdatePlatformOrganization = z.object({
  notificationEmail: NotificationEmail,
});

export const PlatformOrganizationDetails = Organization.extend({
  metadata: z
    .record(z.string(), z.string())
    .describe('The key-value pairs stored with the organization when it was created'),
  notificationEmail: NotificationEmail,
});

export const PlatformOrganization = z.object({
  organization: PlatformOrganizationDetails,
  apiKey: CreatedApiKey,
});

export const PlatformOrganizationQuery = z.strictObject({
  slug: z.string().min(1).max(50).describe('The slug the organization was created with'),
});

export const CreatePlatformApiKey = z.object({ name: ApiKeyName });

export const PlatformOrgIdParam = z.object({ orgId: z.string().describe('The organization id.') });
