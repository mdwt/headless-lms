"use client";

import { VideoOffIcon } from "lucide-react";

import type { AssetLink } from "@headless-lms/editor";

import { Spinner } from "./spinner";
import { VideoNotice } from "./media-video-player";

export function AuthoredVideoStatus({ status, percent, reason }: Partial<AssetLink>) {
  if (status === "processing") {
    return (
      <VideoNotice icon={<Spinner className="size-6 shrink-0" />}>
        <p className="tabular-nums">{percent == null ? "Processing" : `Processing ${percent}%`}</p>
        <p className="max-w-[45ch] text-pretty">
          You can save the lesson now. Learners can play the video once it is ready.
        </p>
      </VideoNotice>
    );
  }
  return (
    <VideoNotice icon={<VideoOffIcon aria-hidden className="size-6 shrink-0" />}>
      <p className="max-w-[45ch] text-pretty break-words text-destructive" role="alert">
        {reason ?? "This video could not be processed."}
      </p>
      <p className="max-w-[45ch] text-pretty">
        Learners can&apos;t watch it. Delete this block and add the video again.
      </p>
    </VideoNotice>
  );
}
