"use client";

import { useRef, useState } from "react";
import { VideoOff } from "lucide-react";
import {
  isHLSProvider,
  MediaPlayer,
  type MediaPlayerInstance,
  MediaProvider,
  type MediaProviderAdapter,
  type VideoMimeType,
} from "@vidstack/react";
import { DefaultVideoLayout, defaultLayoutIcons } from "@vidstack/react/player/layouts/default";
import "@vidstack/react/player/styles/default/theme.css";
import "@vidstack/react/player/styles/default/layouts/video.css";

import { FAILURE_TEXT, failureEvents, type Failure } from "./video-failure";

function fileType(contentType: string): VideoMimeType {
  return contentType === "video/webm" || contentType === "video/ogg" ? contentType : "video/mp4";
}

function loadHls(provider: MediaProviderAdapter | null) {
  if (isHLSProvider(provider)) provider.library = () => import("hls.js");
}

export function VideoPlayer({
  url,
  delivery,
  contentType,
  title,
}: {
  url: string;
  delivery: "file" | "hls";
  contentType: string;
  title: string;
}) {
  const player = useRef<MediaPlayerInstance>(null);
  const [menus, setMenus] = useState<HTMLDivElement | null>(null);
  const [failure, setFailure] = useState<{ url: string; kind: Failure } | null>(null);
  const events = failureEvents((kind) =>
    setFailure((current) => (current?.url === url ? current : { url, kind })),
  );

  if (failure?.url === url) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-ink-3">
        <VideoOff className="size-8" />
        <p role="alert" className="max-w-[45ch] text-sm text-pretty">
          {FAILURE_TEXT[failure.kind]}
        </p>
      </div>
    );
  }

  return (
    <div
      ref={setMenus}
      className="w-full [--media-font-family:var(--font-pretendard)] [--video-font-family:var(--font-pretendard)]"
    >
      <MediaPlayer
        ref={player}
        src={{
          src: url,
          type: delivery === "hls" ? "application/x-mpegurl" : fileType(contentType),
        }}
        title={title}
        playsInline
        className="isolate overflow-hidden rounded-md [&_video]:max-h-[45dvh]"
        onProviderChange={loadHls}
        onHlsUnsupported={events.onHlsUnsupported}
        onError={() => events.onError(player.current)}
        onErrorCapture={(e) => events.onErrorCapture(player.current, e.target)}
      >
        <MediaProvider />
        <DefaultVideoLayout icons={defaultLayoutIcons} menuContainer={menus} />
      </MediaPlayer>
    </div>
  );
}
