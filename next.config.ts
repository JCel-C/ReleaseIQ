import type { NextConfig } from "next";
import { securityHeaders } from "./lib/server/securityHeaders";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Self-contained server bundle for the Docker image (.next/standalone/server.js)
  output: "standalone",
  // Note: db/schema.sql is read at runtime and is copied into the image by the Dockerfile.
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders(process.env.NODE_ENV !== "production") }];
  },
};

export default nextConfig;
