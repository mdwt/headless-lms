import { z } from 'zod';
import { idSchema } from './shared.js';

const HOST_NAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
const HOST_IPV6 = /^\[[0-9a-f:.]+\]$/;

function originOf(value: string): string | null {
  if (!URL.canParse(value)) {
    return null;
  }
  const url = new URL(value);
  const web = url.protocol === 'https:' || url.protocol === 'http:';
  const bare = url.pathname === '/' && url.search === '' && url.hash === '';
  const plain = url.username === '' && url.password === '';
  const named = HOST_NAME.test(url.hostname) || HOST_IPV6.test(url.hostname);
  return web && bare && plain && named ? url.origin : null;
}

export const domainSchema = z
  .string()
  .trim()
  .refine((value) => originOf(value) !== null, {
    message: 'Use an origin such as https://learn.example.com, without a path',
  })
  .transform((value) => originOf(value) ?? value);

export const appSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    name: z.string(),
    slug: z.string(),
    domain: z.string(),
    courses: z.boolean(),
    community: z.boolean(),
  })
  .strict();
export type App = z.infer<typeof appSchema>;

const APP_NAME = "The app's name; `GET /api/app` returns it to the frontend on its domain";
const APP_SLUG = "A short identifier, unique among the organization's apps";
const APP_DOMAIN =
  'The origin the app is reached at, such as https://learn.example.com: an http or https scheme, a domain and an optional port, with nothing else. It is stored as that origin, so a trailing slash or a default port is dropped';
const APP_COURSES = 'Whether the app serves courses and downloads';
const APP_COMMUNITY = 'Whether the app serves communities and events';

export const appDescriptions = {
  name: APP_NAME,
  slug: APP_SLUG,
  domain: APP_DOMAIN,
  courses: APP_COURSES,
  community: APP_COMMUNITY,
} as const;

export const appListItemSchema = z.object({
  id: idSchema,
  name: z.string().describe(APP_NAME),
  slug: z.string().describe(APP_SLUG),
  domain: z.string().describe(APP_DOMAIN),
  courses: z.boolean().describe(APP_COURSES),
  community: z.boolean().describe(APP_COMMUNITY),
});
export type AppListItem = z.infer<typeof appListItemSchema>;

export const appDetailSchema = appListItemSchema;
export type AppDetail = z.infer<typeof appDetailSchema>;

export const appNameSchema = z.string().trim().min(1).max(100);
export const appSlugSchema = z
  .string()
  .min(1)
  .max(50)
  .regex(/^[a-z0-9-]+$/, 'Use lowercase letters, numbers, and hyphens only');

export const createAppInputSchema = z
  .object({
    name: appNameSchema,
    slug: appSlugSchema,
    domain: domainSchema,
    courses: z.boolean(),
    community: z.boolean(),
  })
  .strict();
export type CreateAppInput = z.infer<typeof createAppInputSchema>;

export const updateAppInputSchema = z
  .object({
    name: appNameSchema.optional(),
    slug: appSlugSchema.optional(),
    domain: domainSchema.optional(),
    courses: z.boolean().optional(),
    community: z.boolean().optional(),
  })
  .strict();
export type UpdateAppInput = z.infer<typeof updateAppInputSchema>;
