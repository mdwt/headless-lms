"use client";
// Vidstack island for the video nodes. Emits media facts to the host's
// MediaTracking context; plays a file or an HLS manifest. The resume
// choreography lives in media-playback.ts, tested there.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { VideoOffIcon } from "lucide-react";
import {
  HLSProviderLoader,
  isHLSSrc,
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
  type HlsLibrary,
  loadHlsLibrary,
  resumeTarget,
  videoSource,
} from "./media-playback";

type Problem = "missing" | "failed" | "unsupported";

interface VideoFailure {
  url: string;
  problem: Exclude<Problem, "missing">;
}

interface VideoProps {
  assetId?: string;
  url: string;
  name?: string;
  delivery?: "file" | "hls";
}

const PROBLEM_TEXT: Record<Problem, string> = {
  failed: "This video could not be loaded. Reload the page to try again.",
  missing: "This video is not available.",
  unsupported:
    "This browser cannot play this video. Open the page in a current version of Chrome, Edge, Firefox or Safari.",
};

export function videoProblem(
  url: string | undefined,
  failure: VideoFailure | null,
): Problem | null {
  if (!url) return "missing";
  return failure?.url === url ? failure.problem : null;
}

export function VideoProblem({ problem }: { problem: Problem }) {
  return (
    <div
      aria-label="Video"
      className="flex aspect-video w-screen max-w-full select-none flex-col items-center justify-center gap-2 rounded-sm bg-muted p-4 text-center text-muted-foreground text-sm"
      role="group"
    >
      <VideoOffIcon aria-hidden className="size-6 shrink-0" />
      <p className="max-w-[45ch] text-pretty" role="alert">
        {PROBLEM_TEXT[problem]}
      </p>
    </div>
  );
}

export function MediaVideoPlayer({ url, ...props }: Omit<VideoProps, "url"> & { url?: string }) {
  const [failure, setFailure] = useState<VideoFailure | null>(null);
  const problem = videoProblem(url, failure);

  if (problem || !url) return <VideoProblem problem={problem ?? "missing"} />;

  return (
    <VideoPlayer
      {...props}
      onFailure={(next) =>
        setFailure((current) => (current?.url === url ? current : { url, problem: next }))
      }
      url={url}
    />
  );
}

const subscribeToNothing = () => () => {};

function useIsHydrated() {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
}

function useHlsLibrary(isHls: boolean) {
  const [library, setLibrary] = useState<HlsLibrary | "failed" | null>(null);

  useEffect(() => {
    if (!isHls || !HLSProviderLoader.supported) return;
    let isCurrent = true;
    loadHlsLibrary().then(
      (loaded) => {
        if (isCurrent) setLibrary(() => loaded);
      },
      () => {
        if (isCurrent) setLibrary("failed");
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [isHls]);

  return library;
}

function VideoPlayer({
  assetId,
  url,
  name,
  delivery,
  onFailure,
}: VideoProps & { onFailure: (problem: VideoFailure["problem"]) => void }) {
  const { onEvent, startPosition } = useMediaTracking();
  const playerRef = useRef<MediaPlayerInstance>(null);
  const stateRef = useRef(createResumeState());
  const isHydrated = useIsHydrated();
  const source = videoSource(url, name, delivery);
  const isHls = isHLSSrc(source);
  const library = useHlsLibrary(isHls);
  const isProviderReady =
    !isHls || library !== null || (isHydrated && !HLSProviderLoader.supported);

  const duration = () => {
    const raw = playerRef.current?.duration;
    return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
  };
  const emit = (kind: MediaTrackingEvent["kind"], seconds: number) => {
    if (!assetId || !onEvent) return;
    onEvent({ assetId, kind, seconds, duration: duration() });
  };

  if (library === "failed") return <VideoProblem problem="failed" />;

  return (
    <MediaPlayer
      ref={playerRef}
      className="isolate overflow-hidden rounded-sm"
      src={source}
      playsInline
      onProviderChange={(provider) => {
        if (library) configureHls(provider, library);
      }}
      onHlsUnsupported={() => onFailure("unsupported")}
      onError={() =>
        onFailure(playerRef.current?.state.source.src === "" ? "unsupported" : "failed")
      }
      onCanPlay={() => {
        const saved = assetId ? startPosition?.(assetId) : undefined;
        const { target, next } = resumeTarget(stateRef.current, saved, duration());
        stateRef.current = next;
        if (target != null && playerRef.current) {
          playerRef.current.currentTime = target;
        }
      }}
      onErrorCapture={(event) => {
        const fromSource = event.target instanceof HTMLSourceElement;
        if (fromSource && playerRef.current?.provider?.type === "video") {
          onFailure("failed");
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
      {isProviderReady && <VidstackMediaProvider />}
      <DefaultVideoLayout icons={defaultLayoutIcons} />
    </MediaPlayer>
  );
}
