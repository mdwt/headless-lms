import type { ObjectStorage, VideoHost } from "@headless-lms/server";
import { BunnyStreamVideoHost } from "@headless-lms/adapter-video-bunny/server";
import { CloudflareStreamVideoHost } from "@headless-lms/adapter-video-cloudflare/server";
import { MediaConvertVideoHost } from "@headless-lms/adapter-video-mediaconvert/server";
import { MuxVideoHost } from "@headless-lms/adapter-video-mux/server";
import { VIDEO_PROVIDERS, type VideoConfig } from "./config.js";

function named(provider: keyof typeof VIDEO_PROVIDERS, build: () => VideoHost): VideoHost {
  try {
    return build();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${VIDEO_PROVIDERS[provider].name} refused its configuration: ${reason}`, {
      cause: error,
    });
  }
}

export function buildVideoHosts(
  config: VideoConfig,
  storage: ObjectStorage,
): { video?: VideoHost; videoHosts: VideoHost[] } {
  const { cloudflare, mux, bunny, mediaconvert } = config;
  const hosts: VideoHost[] = [
    ...(cloudflare ? [named("cloudflare", () => new CloudflareStreamVideoHost(cloudflare))] : []),
    ...(mux ? [named("mux", () => new MuxVideoHost(mux))] : []),
    ...(bunny ? [named("bunny", () => new BunnyStreamVideoHost(bunny))] : []),
    ...(mediaconvert
      ? [named("mediaconvert", () => new MediaConvertVideoHost(mediaconvert, storage))]
      : []),
  ];
  const video = hosts.find((host) => host.id === config.active);
  return { ...(video && { video }), videoHosts: hosts.filter((host) => host !== video) };
}
