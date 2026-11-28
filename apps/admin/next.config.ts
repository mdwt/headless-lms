import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Admin dashboard for the headless LMS — back-office surface.
  // The SDK and the installed editor ship TypeScript source from the
  // workspace, so Next must transpile them (this also keeps the editor's
  // 'use client' directives intact).
  transpilePackages: ["@headless-lms/sdk", "@headless-lms/editor", "@headless-lms/content-plate"],
  // pino resolves transports at runtime; bundling it breaks that.
  serverExternalPackages: ["pino"],
  // Dev-only: each server-side fetch is logged, so an API call and the line it
  // produced sit together.
  logging: { fetches: { fullUrl: true } },
  async redirects() {
    return [
      {
        source: "/courses/:courseId",
        destination: "/courses/:courseId/content",
        permanent: false,
      },
      {
        source: "/downloads/:downloadId",
        destination: "/downloads/:downloadId/assets",
        permanent: false,
      },
      {
        source: "/settings",
        destination: "/settings/general",
        permanent: false,
      },
      {
        source: "/events/:eventId",
        destination: "/events/:eventId/details",
        permanent: false,
      },
      {
        source: "/communities/:communityId",
        destination: "/communities/:communityId/spaces",
        permanent: false,
      },
      {
        source: "/communities/:communityId/spaces/:spaceId",
        destination: "/communities/:communityId/spaces/:spaceId/settings",
        permanent: false,
      },
      {
        source: "/automations",
        destination: "/automations/workflows",
        permanent: false,
      },
      {
        source: "/automations/webhooks/:webhookId",
        destination: "/automations/webhooks/:webhookId/settings",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
