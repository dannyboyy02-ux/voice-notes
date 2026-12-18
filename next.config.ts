import type { NextConfig } from "next";
import { securityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // ffmpeg (used only to cut a voice sample for voice recognition) is a binary: kept out of the bundler and
  // shipped with the one function that runs it.
  serverExternalPackages: ["@ffmpeg-installer/ffmpeg"],
  outputFileTracingIncludes: { "/api/voices": ["./node_modules/@ffmpeg-installer/linux-x64/**"] },
  async headers() {
    return [
      {
        // Every page and API response. SUPABASE_URL is read at build time, so a new project needs a redeploy.
        source: "/:path*",
        headers: securityHeaders(process.env.SUPABASE_URL),
      },
      {
        // The service worker must never be served stale, or push fixes do not reach the phone.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
