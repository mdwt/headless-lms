"use server";

// Server actions for the course Settings tab.

import { revalidatePath } from "next/cache";
import { Content } from "@headless-lms/sdk";

import { refusable, refusableValue, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import type { CommentSettings, CourseSettings } from "@/lib/api/types";

/** Set or clear (null) the course's cover. */
export async function setCourseThumbnailAction(
  courseId: string,
  thumbnailAssetId: string | null,
): Promise<Refusal | null> {
  const refusal = await refusable(async () => {
    await Content.updateCourse({ courseId, thumbnailAssetId }, await authHeaders());
  });
  if (refusal) return refusal;
  revalidatePath("/courses/[courseId]/settings", "page");
  revalidatePath("/courses");
  return null;
}

/** Comment settings live on the course, so a write is a course update whose
 *  settings carry the whole `comments` block. */
export async function setCommentsSettingsAction(
  courseId: string,
  comments: CommentSettings,
): Promise<CourseSettings | Refusal> {
  return refusableValue(async () => {
    const course = await Content.updateCourse(
      { courseId, settings: { comments } },
      await authHeaders(),
    );
    revalidatePath("/courses/[courseId]/settings", "page");
    // Turning comments off (or requiring review) changes what the moderation
    // queue holds, so the Comments tab is stale too.
    revalidatePath("/courses/[courseId]/discussion", "page");
    return course.settings;
  });
}
