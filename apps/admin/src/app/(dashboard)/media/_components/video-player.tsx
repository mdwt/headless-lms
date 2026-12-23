"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { VideoOff } from "lucide-react";
import {
  HLSProviderLoader,
  isHLSProvider,
  isHLSSrc,
  MediaPlayer,
  type MediaPlayerInstance,
  MediaProvider,
  type VideoMimeType,
} from "@vidstack/react";
import { DefaultVideoLayout, defaultLayoutIcons } from "@vidstack/react/player/layouts/default";
import "@vidstack/react/player/styles/default/theme.css";
import "@vidstack/react/player/styles/default/layouts/video.css";

import { type HlsLibrary, loadHlsLibrary } from "./hls-library";
import { FAILURE_TEXT, failureEvents, type Failure } from "./video-failure";

function fileType(contentType: string): VideoMimeType {
  return contentType === "video/webm" || contentType === "video/ogg" ? contentType : "video/mp4";
}

function useHlsLibrary(isNeeded: boolean, onFailure: (problem: "failed") => void) {
  const [library, setLibrary] = useState<HlsLibrary | null>(null);

  useEffect(() => {
    if (!isNeeded) return;
    let isCurrent = true;
    loadHlsLibrary().then(
      (loaded) => {
        if (isCurrent) setLibrary(() => loaded);
      },
      () => {
        if (isCurrent) onFailure("failed");
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [isNeeded, onFailure]);

  return library;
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
  const onFailure = useCallback(
    (kind: Failure) => setFailure((current) => (current?.url === url ? current : { url, kind })),
    [url],
  );
  const events = failureEvents(onFailure);
  const source = {
    src: url,
    type: delivery === "hls" ? ("application/x-mpegurl" as const) : fileType(contentType),
  };
  const isHls = isHLSSrc(source);
  const [isInView, setIsInView] = useState(false);
  const library = useHlsLibrary(isHls && isInView && HLSProviderLoader.supported, onFailure);
  const isProviderReady = !isHls || library !== null || !HLSProviderLoader.supported;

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
        src={source}
        viewType="video"
        title={title}
        playsInline
        className="isolate overflow-hidden rounded-md [&_video]:max-h-[45dvh]"
        onProviderChange={(provider) => {
          if (isHLSProvider(provider) && library) {
            provider.library = library;
          }
        }}
        onCanLoad={() => setIsInView(true)}
        onHlsUnsupported={events.onHlsUnsupported}
        onError={() => events.onError(player.current)}
        onErrorCapture={(e) => events.onErrorCapture(player.current, e.target)}
      >
        {isProviderReady && <MediaProvider />}
        <DefaultVideoLayout icons={defaultLayoutIcons} menuContainer={menus} />
      </MediaPlayer>
    </div>
  );
}
