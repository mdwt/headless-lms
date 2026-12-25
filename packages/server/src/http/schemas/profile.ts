import { z } from 'zod';
import { boundedJsonSchema, idSchema, profileDetailSchema } from '@headless-lms/core/schemas';

export const ProfileDetail = profileDetailSchema;
export type ProfileDetail = z.infer<typeof ProfileDetail>;

export const UpdateProfile = z
  .object({
    displayName: z.string().trim().max(80).nullable().optional().describe('Null clears it.'),
    headline: z.string().trim().max(160).nullable().optional().describe('Null clears it.'),
    bio: z.string().trim().max(2_000).nullable().optional().describe('Null clears it.'),
    imageAssetId: idSchema
      .nullable()
      .optional()
      .describe(
        'A ready image you uploaded in this organization as a member upload (`requestUpload` with `source: member`); null clears the photo',
      ),
    extra: boundedJsonSchema(16 * 1024).optional(),
  })
  .strict();
