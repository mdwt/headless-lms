import { z } from 'zod';

export const Installation = z.object({
  signUpDisabled: z
    .boolean()
    .describe(
      'When true, only a person with an open invite can sign up, and only the platform key creates organizations.',
    ),
});
