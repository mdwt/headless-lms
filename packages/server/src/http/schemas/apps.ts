import { z } from 'zod';
import {
  appDescriptions,
  appListItemSchema,
  appNameSchema,
  appSlugSchema,
  domainSchema,
} from '@headless-lms/core/schemas';
import type { App as StoredApp } from '@headless-lms/core/types';

const APP_NAME = appDescriptions.name;
const APP_SLUG = appDescriptions.slug;
const APP_DOMAIN = appDescriptions.domain;
const APP_COURSES = appDescriptions.courses;
const APP_COMMUNITY = appDescriptions.community;

export const App = appListItemSchema;
export type App = z.infer<typeof App>;

export function appView(app: StoredApp): App {
  return {
    id: app.id,
    name: app.name,
    slug: app.slug,
    domain: app.domain,
    courses: app.courses,
    community: app.community,
  };
}

export const AppList = z.array(App);
export type AppList = z.infer<typeof AppList>;

export const CreateApp = z.object({
  name: appNameSchema.describe(APP_NAME),
  slug: appSlugSchema.describe(APP_SLUG),
  domain: domainSchema.describe(APP_DOMAIN),
  courses: z.boolean().describe(APP_COURSES),
  community: z.boolean().describe(APP_COMMUNITY),
});
export type CreateApp = z.infer<typeof CreateApp>;

export const UpdateApp = z.object({
  name: appNameSchema.optional().describe(APP_NAME),
  slug: appSlugSchema.optional().describe(APP_SLUG),
  domain: domainSchema.optional().describe(APP_DOMAIN),
  courses: z.boolean().optional().describe(APP_COURSES),
  community: z.boolean().optional().describe(APP_COMMUNITY),
});
export type UpdateApp = z.infer<typeof UpdateApp>;

export const AppIdParam = z.object({ appId: z.string().describe("The app's id") });
export type AppIdParam = z.infer<typeof AppIdParam>;

export const AppLookup = z.object({
  organization: z.object({ name: z.string().describe("The organization's name") }),
  app: z.object({
    name: z.string().describe("The app's name"),
    courses: z.boolean().describe(APP_COURSES),
    community: z.boolean().describe(APP_COMMUNITY),
  }),
});
export type AppLookup = z.infer<typeof AppLookup>;
