import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

const adminSrc = r("./apps/admin/src/");

export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@headless-lms/core/types",
        replacement: r("./packages/core/src/types/index.ts"),
      },
      {
        find: "@headless-lms/core/schemas",
        replacement: r("./packages/core/src/types/schemas/index.ts"),
      },
      {
        find: "@headless-lms/editor",
        replacement: r("./packages/editor/src/index.ts"),
      },
      {
        find: "@headless-lms/server",
        replacement: r("./packages/server/src/index.ts"),
      },
      {
        find: "@headless-lms/plugin-slack",
        replacement: r("./plugins/slack/src/index.ts"),
      },
      {
        find: "@headless-lms/adapter-auth",
        replacement: r("./adapters/auth/src/index.ts"),
      },
      {
        find: "@headless-lms/adapter-db/schema/better-auth",
        replacement: r("./adapters/db/src/schema/better-auth.ts"),
      },
      {
        find: "@headless-lms/adapter-db",
        replacement: r("./adapters/db/src/index.ts"),
      },
      {
        find: "@headless-lms/adapter-body-markdown",
        replacement: r("./adapters/body-markdown/src/index.ts"),
      },
      {
        find: "@headless-lms/adapter-pubsub-postgres",
        replacement: r("./adapters/pubsub-postgres/src/index.ts"),
      },
      {
        find: "@headless-lms/adapter-defaults/events/outbox-relay",
        replacement: r("./adapters/defaults/src/events/outbox-relay.ts"),
      },
      {
        find: "@headless-lms/adapter-defaults/logging/request-context",
        replacement: r("./adapters/defaults/src/logging/request-context.ts"),
      },
      {
        find: "@headless-lms/adapter-defaults/email",
        replacement: r("./adapters/defaults/src/email/index.ts"),
      },
      {
        find: "@headless-lms/adapter-defaults/storage",
        replacement: r("./adapters/defaults/src/storage/index.ts"),
      },
      {
        find: "@headless-lms/adapter-defaults/events",
        replacement: r("./adapters/defaults/src/events/index.ts"),
      },
      {
        find: "@headless-lms/adapter-defaults/logging",
        replacement: r("./adapters/defaults/src/logging/index.ts"),
      },
      {
        find: "@headless-lms/adapter-defaults/workflows",
        replacement: r("./adapters/defaults/src/workflows/index.ts"),
      },
      {
        find: "@headless-lms/adapter-defaults/body",
        replacement: r("./adapters/defaults/src/body/index.ts"),
      },
      {
        find: "@headless-lms/adapter-defaults/webhooks",
        replacement: r("./adapters/defaults/src/webhooks/index.ts"),
      },
      {
        find: "@headless-lms/adapter-defaults/video",
        replacement: r("./adapters/defaults/src/video/index.ts"),
      },
      {
        find: "@headless-lms/adapter-storage-minio",
        replacement: r("./adapters/storage-minio/src/index.ts"),
      },
      {
        find: "@headless-lms/adapter-storage-s3",
        replacement: r("./adapters/storage-s3/src/index.ts"),
      },
      {
        find: "@headless-lms/adapter-video-cloudflare/server",
        replacement: r("./adapters/video-cloudflare/src/server/index.ts"),
      },
      {
        find: "@headless-lms/adapter-video-cloudflare/client",
        replacement: r("./adapters/video-cloudflare/src/client/index.ts"),
      },
      {
        find: "@headless-lms/adapter-video-mux/server",
        replacement: r("./adapters/video-mux/src/server/index.ts"),
      },
      {
        find: "@headless-lms/adapter-video-mux/client",
        replacement: r("./adapters/video-mux/src/client/index.ts"),
      },
      {
        find: "@headless-lms/adapter-video-bunny/server",
        replacement: r("./adapters/video-bunny/src/server/index.ts"),
      },
      {
        find: "@headless-lms/adapter-video-bunny/client",
        replacement: r("./adapters/video-bunny/src/client/index.ts"),
      },
      {
        find: "@headless-lms/adapter-video-mediaconvert/server",
        replacement: r("./adapters/video-mediaconvert/src/server/index.ts"),
      },
      {
        find: "@headless-lms/adapter-video-mediaconvert/client",
        replacement: r("./adapters/video-mediaconvert/src/client/index.ts"),
      },
      {
        find: "@headless-lms/adapter-workflow-cloudflare/server",
        replacement: r("./adapters/workflow-cloudflare/src/server/index.ts"),
      },
      {
        find: "@headless-lms/video-upload",
        replacement: r("./packages/video-upload/src/index.ts"),
      },
      {
        find: /^@headless-lms\/core\/shared\/([a-z-]+)$/,
        replacement: r("./packages/core/src/shared/$1.ts"),
      },
      {
        find: /^@headless-lms\/core\/([a-z-]+)$/,
        replacement: r("./packages/core/src/$1/index.ts"),
      },
      {
        find: /^@\//,
        replacement: adminSrc,
        customResolver(source, importer, options) {
          return importer?.startsWith(adminSrc)
            ? this.resolve(source, importer, { ...options, skipSelf: true })
            : null;
        },
      },
    ],
  },
  test: {
    environment: "node",
    testTransformMode: { ssr: ["**/apps/student/src/**/*.test.tsx"] },
    include: ["**/src/**/*.test.{ts,tsx}", "apps/website/components/**/*.test.{ts,tsx}"],
    globalSetup: ["./vitest.global-setup.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
  },
});
