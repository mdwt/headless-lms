import type { EditorModule } from "@headless-lms/editor";

import type { Activity, ActivitySettings } from "@/lib/api/types";

import { activityAssetIds } from "./activity-asset-ids";
import { saveRefusal } from "./save-refusal";

export async function copyActivityFiles(
  editor: Pick<EditorModule, "assetIds" | "meta">,
  activity: Pick<Activity, "files" | "settings">,
  create: (assetIds: string[]) => Promise<void>,
): Promise<void> {
  const files = activity.files.map((file) => file.assetId);
  const { content } = (activity.settings ?? {}) as ActivitySettings;
  const used = activityAssetIds(editor, content);
  if (!used?.length) return create(files);
  try {
    await create(used);
  } catch (err) {
    const leftOut = used.some((id) => !files.includes(id));
    if (!leftOut || !saveRefusal(err)) throw err;
    await create(files);
  }
}
