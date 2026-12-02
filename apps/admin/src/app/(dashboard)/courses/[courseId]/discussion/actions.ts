"use server";

// Server actions for the course's moderation queue. The comment settings action
// lives with the Settings tab (`../settings/actions`).

import { revalidatePath } from "next/cache";
import { Discussion } from "@headless-lms/sdk";

import { refusable, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";

export async function approveCommentAction(commentId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Discussion.approveComment({ commentId }, await authHeaders());
    revalidatePath("/courses/[courseId]/discussion", "page");
  });
}

export async function removeCommentAction(commentId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Discussion.removeComment({ commentId }, await authHeaders());
    revalidatePath("/courses/[courseId]/discussion", "page");
  });
}

export async function restoreCommentAction(commentId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Discussion.restoreComment({ commentId }, await authHeaders());
    revalidatePath("/courses/[courseId]/discussion", "page");
  });
}

export async function replyToCommentAction(
  activityId: string,
  parentId: string,
  body: string,
): Promise<Refusal | null> {
  return refusable(async () => {
    await Discussion.createActivityComment({ activityId, parentId, body }, await authHeaders());
    revalidatePath("/courses/[courseId]/discussion", "page");
  });
}

export async function dismissCommentFlagsAction(commentId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Discussion.resolveCommentFlags(
      { commentId, resolution: "dismissed" },
      await authHeaders(),
    );
    revalidatePath("/courses/[courseId]/discussion", "page");
  });
}

/** Selection actions. One request per comment — there is no batch endpoint —
 *  but a single revalidate, so the queue redraws once rather than per row. */
export async function bulkApproveCommentsAction(commentIds: string[]): Promise<Refusal | null> {
  return refusable(async () => {
    const headers = await authHeaders();
    await Promise.all(
      commentIds.map((commentId) => Discussion.approveComment({ commentId }, headers)),
    );
    revalidatePath("/courses/[courseId]/discussion", "page");
  });
}

export async function bulkRemoveCommentsAction(commentIds: string[]): Promise<Refusal | null> {
  return refusable(async () => {
    const headers = await authHeaders();
    await Promise.all(
      commentIds.map((commentId) => Discussion.removeComment({ commentId }, headers)),
    );
    revalidatePath("/courses/[courseId]/discussion", "page");
  });
}
