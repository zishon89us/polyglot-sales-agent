// The framework's settings. The process that serves the app is
// `server.ts`; this file says only what the build and the framework do.

import type { NextConfig } from "next";

const config: NextConfig = {
  // H9: the framework does not name itself.
  poweredByHeader: false,
  // The types are checked by the repository's own type check, with its
  // own settings; the build does not check them a second time.
  typescript: { ignoreBuildErrors: true },
  // No image service: `server.ts` answers its address 404, and no page uses it.
  images: { unoptimized: true },
};

export default config;
