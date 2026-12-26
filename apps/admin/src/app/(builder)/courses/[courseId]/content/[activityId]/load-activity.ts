import { notFound } from "next/navigation";

import { foundById } from "@/lib/api/found";
import { serverApi } from "@/lib/api/server";
import { getPermissions } from "@/lib/auth/server-permissions";
import { requireAuth } from "@/lib/auth/server-session";

export const BUILDER_PANELS = ["curriculum", "blocks", "settings"] as const;
export type BuilderPanel = (typeof BUILDER_PANELS)[number];

export function panelFromParam(value: string | undefined): BuilderPanel | "none" | undefined {
  if (value === "none") return "none";
  return BUILDER_PANELS.find((panel) => panel === value);
}

export async function loadLesson(courseId: string, activityId: string) {
  await requireAuth();
  if (!(await getPermissions()).has("courses:write", courseId)) return null;
  const activity = await serverApi.getActivity(courseId, activityId);
  if (!activity) notFound();
  return activity;
}

export async function loadActivity(courseId: string, activityId: string) {
  await requireAuth();
  if (!(await getPermissions()).has("courses:write", courseId)) return null;

  const [course, modules, activity] = await foundById(
    Promise.all([
      serverApi.getCourse(courseId),
      serverApi.moduleTree(courseId),
      serverApi.getActivity(courseId, activityId),
    ]),
  );
  const parent = activity ? modules.find((m) => m.id === activity.moduleId) : undefined;
  if (!parent || !activity) notFound();

  return { course, modules, parent, activity };
}
