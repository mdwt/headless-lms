"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { unstable_rethrow } from "next/navigation";
import { CircleAlert } from "lucide-react";

import type { Asset } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

import { getAssetAction } from "../actions";
import { freshAsset } from "../asset-link";
import { isVideo } from "../asset-state";

const VideoPlayer = dynamic(() => import("./video-player").then((m) => m.VideoPlayer), {
  ssr: false,
  loading: () => <Skeleton className="aspect-video w-full rounded-md" />,
});

export function OpenedPreview({ asset }: { asset: Asset }) {
  const { id } = asset;
  const [opened, setOpened] = useState<Awaited<ReturnType<typeof freshAsset>> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    freshAsset(id, getAssetAction).then(
      (read) => {
        if (isCurrent) setOpened(read);
      },
      (err: unknown) => {
        unstable_rethrow(err);
        if (isCurrent) setProblem((err as Error).message);
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [id]);

  if (problem) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-ink-3">
        <CircleAlert className="size-8" />
        <p role="alert" className="text-sm text-pretty">
          {problem}
        </p>
      </div>
    );
  }
  if (!opened) {
    return (
      <Skeleton className={cn("w-full rounded-md", isVideo(asset) ? "aspect-video" : "h-52")} />
    );
  }
  return isVideo(opened) && opened.delivery ? (
    <VideoPlayer
      url={opened.url}
      delivery={opened.delivery}
      contentType={opened.contentType}
      title={opened.filename}
    />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={opened.url} alt="" className="max-h-[45dvh] w-auto rounded-md object-contain" />
  );
}
