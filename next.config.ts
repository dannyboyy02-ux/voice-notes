import type { NextConfig } from "next";
import { securityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // Listening to voices needs ffmpeg, the program that runs the voice model, and the model: kept out of the
  // bundler and shipped with the one route that uses them, for the server's kind of machine only.
  serverExternalPackages: ["@ffmpeg-installer/ffmpeg", "onnxruntime-node"],
  outputFileTracingIncludes: {
    "/api/voices/listen": ["./models/voice.onnx", "./node_modules/@ffmpeg-installer/linux-x64/**", "./node_modules/onnxruntime-node/bin/napi-v6/linux/x64/**"],
  },
  outputFileTracingExcludes: {
    "/api/voices/listen": ["./node_modules/onnxruntime-node/bin/napi-v6/{darwin,win32}/**", "./node_modules/onnxruntime-node/bin/napi-v6/linux/arm64/**"],
  },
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
