// Invites resource schemas — domain-owned invites (staff + student).
import { z } from 'zod';
import { domainSchema, emailSchema, roleKeySchema } from '@headless-lms/core/schemas';

export const CreateInvite = z
  .object({
    email: emailSchema,
    roleKey: roleKeySchema
      .default('member')
      .describe('The org role the invite gives; `member` when left out.'),
    firstName: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'The first name the organization sees for the person until they accept. When `firstName` or `lastName` is given, both replace the name on a pending invite to the same email; otherwise that name is kept.',
      ),
    lastName: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'The last name the organization sees for the person until they accept. When `firstName` or `lastName` is given, both replace the name on a pending invite to the same email; otherwise that name is kept.',
      ),
    sendEmail: z
      .boolean()
      .default(true)
      .describe(
        'Whether the invite link is emailed; `true` when left out. Without the email the person is still invited and can be given access and roles.',
      ),
    domain: domainSchema
      .optional()
      .describe(
        "The domain the invite link opens, for a role with no permissions: one of the organization's apps (409 otherwise). Absent → the app that serves courses. An invite for a role with permissions opens the admin app.",
      ),
  })
  .strict();
export type CreateInvite = z.infer<typeof CreateInvite>;

export const ResendInvite = z.strictObject({
  domain: domainSchema
    .optional()
    .describe(
      "The domain the invite link opens, for a role with no permissions: one of the organization's apps (409 otherwise). Absent → the app that serves courses. An invite for a role with permissions opens the admin app.",
    ),
});
export type ResendInvite = z.infer<typeof ResendInvite>;

export const InviteTokenParam = z.object({
  token: z.string().min(1).describe('The invite token from the invitation link.'),
});
export type InviteTokenParam = z.infer<typeof InviteTokenParam>;

/** Everything the invite landing page needs to render: who the invitation is
 *  for, and the names the admin entered, which prefill sign-up. Whether the
 *  address already has a login is not reported — the sign-up form discovers
 *  that from a duplicate-signup rejection and switches to sign-in. */
export const GetInviteResult = z.object({
  email: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
});
export type GetInviteResult = z.infer<typeof GetInviteResult>;

/** Redeem: mints the session and accepts the invite in one request. `name` is
 *  required only when no account exists yet (the sign-up branch). The email is
 *  never sent — it is read from the invitation row, so it cannot be steered. */
export const RedeemInvite = z.object({
  token: z.string().min(1),
  password: z.string().min(1),
  name: z.string().min(1).optional(),
});
export type RedeemInvite = z.infer<typeof RedeemInvite>;

export const RedeemInviteResult = z.object({ status: z.literal('accepted') });
export type RedeemInviteResult = z.infer<typeof RedeemInviteResult>;

export const AcceptInvite = z.object({ token: z.string().min(1) }).strict();
export type AcceptInvite = z.infer<typeof AcceptInvite>;

export const AcceptInviteResult = z.object({});
export type AcceptInviteResult = z.infer<typeof AcceptInviteResult>;
