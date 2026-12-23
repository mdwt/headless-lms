import type { AdapterOverrides, ObjectStorage } from "@headless-lms/server";
import { BunnyStreamVideoHost } from "@headless-lms/adapter-video-bunny";
import { CloudflareStreamVideoHost } from "@headless-lms/adapter-video-cloudflare";
import { MediaConvertVideoHost } from "@headless-lms/adapter-video-mediaconvert";
import { MuxVideoHost } from "@headless-lms/adapter-video-mux";
import type { VideoConfig } from "./config.js";

type VideoHost = NonNullable<AdapterOverrides["video"]>;

export function buildVideoHosts(
  config: VideoConfig,
  storage: ObjectStorage,
): { video?: VideoHost; videoHosts: VideoHost[] } {
  const { cloudflare, mux, bunny, mediaconvert } = config;
  const hosts: VideoHost[] = [
    ...(cloudflare ? [new CloudflareStreamVideoHost(cloudflare)] : []),
    ...(mux ? [new MuxVideoHost(mux)] : []),
    ...(bunny ? [new BunnyStreamVideoHost(bunny)] : []),
    ...(mediaconvert ? [new MediaConvertVideoHost(mediaconvert, storage)] : []),
  ];
  const video = hosts.find((host) => host.id === config.active);
  return { ...(video && { video }), videoHosts: hosts.filter((host) => host !== video) };
}
