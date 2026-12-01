import { createNotificationCategoryLists } from "@headless-lms/core/shared/notification-categories";
import type { NotificationCategory } from "@headless-lms/core/types";

export const DEFAULT_CATEGORIES: Record<"org" | "community", NotificationCategory[]> = {
  org: [
    {
      key: "courses",
      covers: [{ type: "course.completed", reasons: ["subject"] }],
      channels: { email: { default: true, locked: false }, inApp: { default: true, locked: true } },
    },
  ],
  community: [
    {
      key: "posts",
      covers: [{ type: "post.created", reasons: ["space_member"] }],
      channels: { inApp: { default: true, locked: false } },
    },
  ],
};

export const categoryLists = createNotificationCategoryLists(
  { defaults: (scope) => DEFAULT_CATEGORIES[scope] },
  { list: () => ["inApp", "email"] },
);
