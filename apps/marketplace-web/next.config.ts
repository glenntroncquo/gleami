import type { NextConfig } from "next";
import path from "node:path";
import { fileURLToPath } from "node:url";

const nextConfig: NextConfig = {
  trailingSlash: false,
  poweredByHeader: false,
  experimental: {
    globalNotFound: true,
  },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "kvhinnhnwgvdpzggdnxs.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
  turbopack: {
    root: path.dirname(fileURLToPath(import.meta.url)),
  },
  // Temporary redirect while we launch for salons — remove to restore the homepage.
  async redirects() {
    return [
      { source: "/", destination: "/nl-be/voor-salons", permanent: false },
      { source: "/nl-be", destination: "/nl-be/voor-salons", permanent: false },
      { source: "/fr-be", destination: "/fr-be/pour-salons", permanent: false },
      { source: "/en", destination: "/en/for-salons", permanent: false },
      { source: "/nl-nl", destination: "/nl-nl/voor-salons", permanent: false },
      { source: "/fr-fr", destination: "/fr-fr/pour-salons", permanent: false },
      { source: "/de-de", destination: "/de-de/fuer-salons", permanent: false },
    ];
  },
};

export default nextConfig;
