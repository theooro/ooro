import { seoRedirects } from "./src/lib/seo/redirects";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Preserve the validated loopback origin for middleware redirects.
  skipMiddlewareUrlNormalize: true,
  poweredByHeader: false,
  // Keep one deterministic app stylesheet in production output. This
  // avoids the Next 15 CSS chunk manifest pointing at the virtual
  // `static/css/app/layout.css` path when only hashed chunks were emitted.
  experimental: { cssChunking: false },
  // Shared domain code in apps/api uses the ".js" specifiers its own compiler requires.
  webpack: (config) => {
    config.resolve.extensionAlias = { ".js": [".ts", ".js"] };
    return config;
  },
  async redirects() {
    return [
      ...seoRedirects(),
      { source: "/cities", destination: "/#cities", permanent: false },
      { source: "/network", destination: "/#network", permanent: false },
      ...["www.theooro.com", "ooro.media", "www.ooro.media", "ooro.network", "www.ooro.network", "ooro.digital", "www.ooro.digital", "oroo.tech", "www.oroo.tech"].map(host => ({
        source: "/:path*",
        has: [{ type: "host" as const, value: host }],
        destination: "https://theooro.com/:path*",
        permanent: true,
      })),
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
        ],
      },
    ];
  },
};

export default function loadConfig(phase: string): NextConfig {
  if (phase === "phase-production-server") {
    if ((process.env.OORO_SESSION_SECRET?.trim().length ?? 0) < 32) {
      throw new Error("OORO_SESSION_SECRET must have at least 32 characters in production");
    }
    if (!process.env.DATABASE_URL?.trim()) throw new Error("DATABASE_URL required in production");
    if (!process.env.OORO_BACKEND_API_URL?.trim() && !process.env.NEXT_PUBLIC_API_URL?.trim()) {
      throw new Error("OORO_BACKEND_API_URL or NEXT_PUBLIC_API_URL required in production");
    }
  }
  return nextConfig;
}
