import type { EditorModule } from "@headless-lms/editor";

import type { Activity, ActivitySettings } from "@/lib/api/types";

import { activityAssetIds } from "./activity-asset-ids";
import { saveRefusal } from "./save-refusal";

export async function copyActivityFiles(
  editor: Pick<EditorModule, "assetIds" | "meta">,
  activity: Pick<Activity, "files" | "settings">,
  create: (assetIds: string[]) => Promise<void>,
): Promise<boolean> {
  const files = activity.files
    .filter((file) => file.status !== "failed")
    .map((file) => file.assetId);
  const { content } = (activity.settings ?? {}) as ActivitySettings;
  const used = activityAssetIds(editor, content);
  if (!used?.length) {
    await create(files);
    return true;
  }
  try {
    await create(used);
    return true;
  } catch (err) {
    const leftOut = used.some((id) => !files.includes(id));
    if (!leftOut || !saveRefusal(err)) throw err;
    await create(files);
    return false;
  }
}

export function copyNotice(lessons: string[]): string | null {
  if (lessons.length === 0) return null;
  const names = new Intl.ListFormat("en-GB").format(lessons.map((title) => `“${title}”`));
  return lessons.length === 1
    ? `A video in ${names} is not available and is missing from the copy. Remove its block there and add the video again.`
    : `Videos in ${names} are not available and are missing from the copy. Remove their blocks there and add the videos again.`;
}
