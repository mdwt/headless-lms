"use server";

// Server actions for course-builder (detail) mutations.

import { revalidatePath } from "next/cache";
import { Content, type JsonValueInput } from "@headless-lms/sdk";

import editorModule from "@/editor.config";
import { refusable, refusableValue, refusalOf, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import type { ActivitySettings, Course, CourseSettings, ModuleTree } from "@/lib/api/types";

import { activityAssetIds } from "./_lib/activity-asset-ids";
import { copyActivityFiles } from "./_lib/copy-activity-files";
import { saveRefusal, type SaveRefusal } from "./_lib/save-refusal";

/**
 * Revalidate the builder route AND the courses list. The `[courseId]` + "page"
 * scope revalidates the dynamic detail page for any course; module/activity
 * counts and course status/title also surface on the list, so revalidate both
 * to avoid cross-route staleness.
 */
function revalidateBuilder(): void {
  revalidatePath("/courses/[courseId]", "page");
  revalidatePath("/courses/[courseId]/content/[activityId]", "page");
  revalidatePath("/courses");
}

// --- modules ---------------------------------------------------------------

export async function reorderModulesAction(
  courseId: string,
  orderedIds: string[],
): Promise<ModuleTree[] | Refusal> {
  return refusableValue(async () => {
    const modules = await Content.reorderModules({ courseId, orderedIds }, await authHeaders());
    revalidateBuilder();
    return modules;
  });
}

export async function createModuleAction(
  courseId: string,
  title: string,
): Promise<ModuleTree[] | Refusal> {
  return refusableValue(async () => {
    const modules = await Content.createModule({ courseId, title }, await authHeaders());
    revalidateBuilder();
    return modules;
  });
}

export async function updateModuleAction(
  moduleId: string,
  title: string,
): Promise<ModuleTree[] | Refusal> {
  return refusableValue(async () => {
    const modules = await Content.updateModule({ moduleId, title }, await authHeaders());
    revalidateBuilder();
    return modules;
  });
}

export async function deleteModuleAction(moduleId: string): Promise<ModuleTree[] | Refusal> {
  return refusableValue(async () => {
    const modules = await Content.deleteModule({ moduleId }, await authHeaders());
    revalidateBuilder();
    return modules;
  });
}

// --- activities ------------------------------------------------------------

export async function reorderActivitiesAction(
  moduleId: string,
  orderedIds: string[],
): Promise<ModuleTree[] | Refusal> {
  return refusableValue(async () => {
    const modules = await Content.reorderActivities({ moduleId, orderedIds }, await authHeaders());
    revalidateBuilder();
    return modules;
  });
}

export async function moveActivityAction(
  activityId: string,
  moduleId: string,
  position: number,
): Promise<ModuleTree[] | Refusal> {
  return refusableValue(async () => {
    const modules = await Content.moveActivity(
      { activityId, moduleId, position },
      await authHeaders(),
    );
    revalidateBuilder();
    return modules;
  });
}

export async function createActivityAction(
  moduleId: string,
  settings: ActivitySettings,
): Promise<ModuleTree[] | Refusal> {
  return refusableValue(async () => {
    const modules = await Content.createActivity(
      { moduleId, settings: settings as Record<string, JsonValueInput> },
      await authHeaders(),
    );
    revalidateBuilder();
    return modules;
  });
}

export async function updateActivitySettingsAction(
  activityId: string,
  patch: Partial<ActivitySettings>,
): Promise<SaveRefusal | Refusal | null> {
  const assetIds = patch.content ? activityAssetIds(editorModule, patch.content) : undefined;
  try {
    await Content.updateActivity(
      {
        activityId,
        settings: patch as Record<string, JsonValueInput>,
        ...(assetIds ? { assetIds } : {}),
      },
      await authHeaders(),
    );
  } catch (err) {
    const refusal = saveRefusal(err) ?? refusalOf(err);
    if (refusal) return refusal;
    throw err;
  }
  revalidateBuilder();
  return null;
}

export async function setActivityPublishedAction(
  activityId: string,
  published: boolean,
): Promise<Refusal | null> {
  const refusal = await refusable(async () => {
    await Content.updateActivity({ activityId, settings: { published } }, await authHeaders());
  });
  if (!refusal) revalidateBuilder();
  return refusal;
}

export async function deleteActivityAction(activityId: string): Promise<ModuleTree[] | Refusal> {
  return refusableValue(async () => {
    const modules = await Content.deleteActivity({ activityId }, await authHeaders());
    revalidateBuilder();
    return modules;
  });
}

// --- course-level writes surfaced by the builder ---------------------------

/** Publish/unpublish from the builder header. */
export async function setCoursePublishedAction(
  courseId: string,
  status: Course["status"],
): Promise<Course | Refusal> {
  return refusableValue(async () => {
    const course = await Content.updateCourse({ courseId, status }, await authHeaders());
    revalidateBuilder();
    return course;
  });
}

/**
 * Duplicate a course by composing existing endpoints: create the course, copy
 * its settings and thumbnail, then recreate every module and activity in
 * order (activities carry their settings blob and their files verbatim).
 */
export async function duplicateCourseAction(
  courseId: string,
): Promise<{ course: Course; incompleteLessons: string[] } | Refusal> {
  return refusableValue(async () => {
    const headers = await authHeaders();
    const [course, modules, activities] = await Promise.all([
      Content.getCourse({ courseId }, headers),
      Content.listModules({ courseId }, headers),
      Content.listActivities({ courseId }, headers),
    ]);

    const created = await Content.createCourse(
      {
        title: `${course.title} (copy)`,
        description: course.description,
        category: course.category,
      },
      headers,
    );
    const copy = await Content.updateCourse(
      {
        courseId: created.id,
        settings: course.settings,
        ...(course.thumbnailAssetId ? { thumbnailAssetId: course.thumbnailAssetId } : {}),
      },
      headers,
    );

    const incompleteLessons: string[] = [];
    const copiedModuleIds = new Set<string>();
    for (const mod of modules) {
      const tree = await Content.createModule({ courseId: copy.id, title: mod.title }, headers);
      const newModule = tree.find((m) => !copiedModuleIds.has(m.id));
      if (!newModule) throw new Error("Couldn't resolve the duplicated module");
      copiedModuleIds.add(newModule.id);

      for (const activity of activities.filter((a) => a.moduleId === mod.id)) {
        const settings =
          activity.settings &&
          typeof activity.settings === "object" &&
          !Array.isArray(activity.settings)
            ? activity.settings
            : null;
        const complete = await copyActivityFiles(editorModule, activity, async (assetIds) => {
          await Content.createActivity({ moduleId: newModule.id, settings, assetIds }, headers);
        });
        if (!complete) {
          const { title } = (settings ?? {}) as ActivitySettings;
          incompleteLessons.push(title || "Untitled activity");
        }
      }
    }

    revalidateBuilder();
    return { course: copy, incompleteLessons };
  });
}

/**
 * Course settings tab. `settings` on a course update is a partial patch, so
 * omitted keys keep their stored value. Returns the complete settings the
 * server stored.
 */
export async function updateCourseSettingsAction(
  courseId: string,
  settings: Partial<CourseSettings>,
): Promise<CourseSettings | Refusal> {
  return refusableValue(async () => {
    const course = await Content.updateCourse({ courseId, settings }, await authHeaders());
    revalidateBuilder();
    return course.settings;
  });
}

/** Edit course details (title / category / description) from the builder sheet. */
export async function updateCourseDetailsAction(
  courseId: string,
  patch: { title: string; category: string; description: string },
): Promise<Course | Refusal> {
  return refusableValue(async () => {
    const course = await Content.updateCourse(
      {
        courseId,
        title: patch.title,
        category: patch.category,
        description: patch.description,
      },
      await authHeaders(),
    );
    revalidateBuilder();
    return course;
  });
}
