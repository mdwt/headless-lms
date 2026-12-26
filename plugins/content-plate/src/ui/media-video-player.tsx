"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ClockIcon, VideoOffIcon } from "lucide-react";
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

import type { AssetLinkStatus } from "@headless-lms/editor";

import { cn } from "../lib/utils";
import { useMediaTracking, type MediaTrackingEvent } from "../media";
import {
  bufferAhead,
  configureHls,
  consumeSeekSuppression,
  createResumeState,
  type HlsLibrary,
  loadHlsLibrary,
  resumeTarget,
  videoSource,
} from "./media-playback";

type Problem = "missing" | "processing" | "failed" | "unsupported";

interface VideoFailure {
  url: string;
  problem: "failed" | "unsupported";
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
  processing: "This video is still processing. Reload the page a little later to watch it.",
  unsupported:
    "This browser cannot play this video. Open the page in a current version of Chrome, Edge, Firefox or Safari.",
};

export function videoProblem(
  url: string | undefined,
  failure: VideoFailure | null,
  status?: AssetLinkStatus,
): Problem | null {
  if (!url) return status === "processing" ? "processing" : "missing";
  return failure?.url === url ? failure.problem : null;
}

export function VideoNotice({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div
      aria-label="Video"
      className="flex aspect-video w-screen max-w-full select-none flex-col items-center justify-center gap-2 rounded-sm bg-muted p-4 text-center text-muted-foreground text-sm"
      role="group"
    >
      {icon}
      {children}
    </div>
  );
}

export function VideoProblem({ problem }: { problem: Problem }) {
  const Icon = problem === "processing" ? ClockIcon : VideoOffIcon;
  return (
    <VideoNotice icon={<Icon aria-hidden className="size-6 shrink-0" />}>
      <p className="max-w-[45ch] text-pretty" role={problem === "processing" ? "status" : "alert"}>
        {PROBLEM_TEXT[problem]}
      </p>
    </VideoNotice>
  );
}

export function MediaVideoPlayer({
  url,
  status,
  ...props
}: Omit<VideoProps, "url"> & { url?: string; status?: AssetLinkStatus }) {
  const [failure, setFailure] = useState<VideoFailure | null>(null);
  const problem = videoProblem(url, failure, status);
  const onFailure = useCallback(
    (next: VideoFailure["problem"]) => {
      if (!url) return;
      setFailure((current) => (current?.url === url ? current : { url, problem: next }));
    },
    [url],
  );

  if (problem || !url) return <VideoProblem problem={problem ?? "missing"} />;

  return <VideoPlayer key={props.assetId ?? url} {...props} onFailure={onFailure} url={url} />;
}

const subscribeToNothing = () => () => {};

function useIsHydrated() {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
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
  const [isInView, setIsInView] = useState(false);
  const [hasOwnSize, setHasOwnSize] = useState(false);
  const library = useHlsLibrary(isHls && isInView && HLSProviderLoader.supported, onFailure);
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

  return (
    <MediaPlayer
      ref={playerRef}
      className={cn(
        "isolate overflow-hidden rounded-sm",
        isHls && !hasOwnSize && "w-screen! max-w-full",
      )}
      src={source}
      viewType="video"
      playsInline
      onCanLoad={() => setIsInView(true)}
      onLoadedMetadata={() => setHasOwnSize(true)}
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
      onPlay={() => {
        if (library) bufferAhead(playerRef.current?.provider, library);
        emit("play", playerRef.current?.currentTime ?? 0);
      }}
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
