"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AssetUrls, UploadedEditorFile } from "@headless-lms/editor";

import { getAssetAction } from "@/app/(dashboard)/media/actions";
import { editorLink } from "@/app/(dashboard)/media/asset-state";
import { startPoll } from "@/app/(dashboard)/media/poll";
import { answerOf } from "@/app/(dashboard)/media/upload-flow";
import { activityAssetUrls } from "@/lib/api/compose";
import { isRefusal } from "@/lib/api/refusal";
import type { Activity } from "@/lib/api/types";

function processingIds(links: AssetUrls): string {
  return Object.keys(links)
    .filter((id) => links[id]?.status === "processing")
    .join(" ");
}

export function useAssetLinks(activity: Pick<Activity, "files">): {
  assetUrls: AssetUrls;
  followFile: <T extends UploadedEditorFile | null>(file: T) => T;
} {
  const [assetUrls, setAssetUrls] = useState(() => activityAssetUrls(activity));
  const unreadable = useRef(new Set<string>());
  const awaited = processingIds(assetUrls);

  useEffect(() => {
    if (!awaited) return;
    return startPoll(async (isCurrent) => {
      const ids = awaited.split(" ").filter((id) => !unreadable.current.has(id));
      const answers = await Promise.all(ids.map((id) => answerOf(() => getAssetAction(id))));
      if (!isCurrent()) return;
      const read = answers.flatMap((answer, index) => {
        if (!answer) return [];
        if (!isRefusal(answer)) return [[answer.id, editorLink(answer)] as const];
        unreadable.current.add(ids[index]!);
        return [];
      });
      if (read.length > 0) {
        setAssetUrls((current) => ({ ...current, ...Object.fromEntries(read) }));
      }
    });
  }, [awaited]);

  const followFile = useCallback(<T extends UploadedEditorFile | null>(file: T): T => {
    if (file?.status === "processing") {
      const { id, status, url, delivery, percent } = file;
      setAssetUrls((current) => ({ ...current, [id]: { status, url, delivery, percent } }));
    }
    return file;
  }, []);

  return { assetUrls, followFile };
}
