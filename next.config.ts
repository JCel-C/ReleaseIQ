import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Self-contained server bundle for the Docker image (.next/standalone/server.js)
  output: "standalone",
  // Note: db/schema.sql is read at runtime and is copied into the image by the Dockerfile.
};

export default nextConfig;
