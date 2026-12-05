import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Both apps use the same voucher renderer without duplicating the document layout.
  turbopack: { root: path.resolve(__dirname, "..") },
  output: "export",
  images: {
    unoptimized: true,
  },
  trailingSlash: true,
};

export default nextConfig;
