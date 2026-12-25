import { z } from 'zod';
import { emailSchema } from '@headless-lms/core/schemas';
import { ApiKeyName, CreatedApiKey } from './access.js';
import { Organization } from './organizations.js';

const PlatformAccountEmail = emailSchema.describe(
  "Where the platform account's emails about this organization are sent, such as a post awaiting review or a flagged message.",
);

const PlatformAccountDescription =
  'How the platform account appears in this organization: the name shown wherever a person is named, such as the team list, post and comment authors, chats, notifications and emails, and the address its emails about the organization go to.';

const PlatformAccountInOrganizationInput = z
  .object({
    firstName: z.string().trim().min(1).max(100),
    lastName: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .nullish()
      .describe('Left out or null when the platform account is a business with a single name.'),
    email: PlatformAccountEmail,
  })
  .describe(PlatformAccountDescription);

const PlatformAccountInOrganization = z
  .object({
    firstName: z.string(),
    lastName: z.string().nullable(),
    email: PlatformAccountEmail,
  })
  .describe(PlatformAccountDescription);

export const CreatePlatformOrganization = z
  .object({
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
    platformAccount: PlatformAccountInOrganizationInput,
  })
  .strict();

export const UpdatePlatformOrganization = z
  .object({
    platformAccount: PlatformAccountInOrganizationInput,
  })
  .strict();

export const PlatformOrganizationDetails = Organization.extend({
  metadata: z
    .record(z.string(), z.string())
    .describe('The key-value pairs stored with the organization when it was created'),
  platformAccount: PlatformAccountInOrganization.nullable().describe(
    'How the platform account appears in this organization. Null for an organization created before this was recorded; the platform account then shows under its own name.',
  ),
});

export const PlatformOrganization = z.object({
  organization: PlatformOrganizationDetails,
  apiKey: CreatedApiKey,
});

export const PlatformOrganizationQuery = z.strictObject({
  slug: z.string().min(1).max(50).describe('The slug the organization was created with'),
});

export const CreatePlatformApiKey = z.object({ name: ApiKeyName }).strict();

export const PlatformOrgIdParam = z.object({ orgId: z.string().describe('The organization id.') });
