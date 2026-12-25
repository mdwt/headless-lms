import { createAssetLinks, type AssetLinks } from "@headless-lms/core/assets";
import type { Logger, VideoHost } from "@headless-lms/core/types";
import { createNotificationCategoryLists } from "@headless-lms/core/shared/notification-categories";
import type { NotificationCategory } from "@headless-lms/core/types";

export const DEFAULT_CATEGORIES: Record<"org" | "community", NotificationCategory[]> = {
  org: [
    {
      key: "courses",
      covers: [{ type: "course.completed", reasons: ["subject"] }],
      channels: { email: { default: true, locked: false }, inApp: { default: true, locked: true } },
    },
  ],
  community: [
    {
      key: "posts",
      covers: [{ type: "post.created", reasons: ["space_member"] }],
      channels: { inApp: { default: true, locked: false } },
    },
  ],
};

export const categoryLists = createNotificationCategoryLists(
  { defaults: (scope) => DEFAULT_CATEGORIES[scope] },
  { list: () => ["inApp", "email"] },
);

const unused = async (): Promise<never> => {
  throw new Error("not used by a read");
};

const refuse = async (): Promise<never> => {
  throw new Error("no signing key");
};

function videoHost(id: string, links: Pick<VideoHost, "playback" | "download">): VideoHost {
  return { id, createUpload: unused, uploaded: unused, status: unused, remove: unused, ...links };
}

export function linksWithBrokenHosts(logger: Logger): AssetLinks {
  return createAssetLinks(
    { presignDownload: async ({ key }) => `https://signed.test/${key}` },
    300,
    {
      hosts: [
        videoHost("storage", {
          playback: async (key) => ({ url: `https://video.test/${key}`, delivery: "file" }),
          download: async (key) => `https://saved.test/${key}`,
        }),
        videoHost("cloudflare", {
          playback: async (key) => ({ url: `https://cloudflare.test/${key}`, delivery: "hls" }),
        }),
        videoHost("throwing", { playback: refuse, download: refuse }),
      ],
      logger,
    },
  );
}
