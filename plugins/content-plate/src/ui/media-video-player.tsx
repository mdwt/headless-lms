"use client";
// Vidstack island for the video nodes. Emits media facts to the host's
// MediaTracking context; plays a file or an HLS manifest. The resume
// choreography lives in media-playback.ts, tested there.
import { useRef } from "react";
import {
  MediaPlayer,
  MediaProvider as VidstackMediaProvider,
  type MediaPlayerInstance,
  type MediaTimeUpdateEventDetail,
} from "@vidstack/react";
import { DefaultVideoLayout, defaultLayoutIcons } from "@vidstack/react/player/layouts/default";
import "@vidstack/react/player/styles/default/theme.css";
import "@vidstack/react/player/styles/default/layouts/video.css";

import { useMediaTracking, type MediaTrackingEvent } from "../media";
import {
  configureHls,
  consumeSeekSuppression,
  createResumeState,
  resumeTarget,
  videoSource,
} from "./media-playback";

export function MediaVideoPlayer({
  assetId,
  url,
  name,
  delivery,
}: {
  assetId?: string;
  url: string;
  name?: string;
  delivery?: "file" | "hls";
}) {
  const { onEvent, startPosition } = useMediaTracking();
  const playerRef = useRef<MediaPlayerInstance>(null);
  const stateRef = useRef(createResumeState());

  const duration = () => {
    const raw = playerRef.current?.duration;
    return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
  };
  const emit = (kind: MediaTrackingEvent["kind"], seconds: number) => {
    if (!assetId || !onEvent) return;
    onEvent({ assetId, kind, seconds, duration: duration() });
  };

  return (
    <MediaPlayer
      ref={playerRef}
      className="overflow-hidden rounded-sm"
      src={videoSource(url, name, delivery)}
      playsInline
      onProviderChange={configureHls}
      onCanPlay={() => {
        const saved = assetId ? startPosition?.(assetId) : undefined;
        const { target, next } = resumeTarget(stateRef.current, saved, duration());
        stateRef.current = next;
        if (target != null && playerRef.current) {
          playerRef.current.currentTime = target;
        }
      }}
      onPlay={() => emit("play", playerRef.current?.currentTime ?? 0)}
      onPause={() => emit("pause", playerRef.current?.currentTime ?? 0)}
      onSeeked={() => {
        const { report, next } = consumeSeekSuppression(stateRef.current);
        stateRef.current = next;
        if (report) {
          emit("seeked", playerRef.current?.currentTime ?? 0);
        }
      }}
      onEnded={() => emit("ended", playerRef.current?.duration ?? 0)}
      onTimeUpdate={(detail: MediaTimeUpdateEventDetail) => emit("timeupdate", detail.currentTime)}
    >
      <VidstackMediaProvider />
      <DefaultVideoLayout icons={defaultLayoutIcons} />
    </MediaPlayer>
  );
}
