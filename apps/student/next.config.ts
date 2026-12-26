import type { NextConfig } from "next";

import { SECURITY_HEADERS } from "../../tools/next/security-headers";

const nextConfig: NextConfig = {
  transpilePackages: ["@headless-lms/sdk", "@headless-lms/editor", "@headless-lms/content-plate"],
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
