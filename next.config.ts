import { admin as geography } from "./src/data/seo/admin-hierarchy";
import { seoRedirects } from "./src/lib/seo/redirects";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Only the edge router needs the path allowlist. Do not bundle the hierarchy into client JS.
  webpack(config, {nextRuntime, webpack}) {
    if (nextRuntime === "edge") {
      const paths = geography.nodes.filter(unit=>unit.level!=="COUNTRY").map(unit=>unit.path);
      config.plugins.push(new webpack.DefinePlugin({OORO_AREA_PATHS: JSON.stringify(paths)}));
    }
    return config;
  },
  reactStrictMode: true,
  poweredByHeader: false,
  // Keep one deterministic app stylesheet in production output. This
  // avoids the Next 15 CSS chunk manifest pointing at the virtual
  // `static/css/app/layout.css` path when only hashed chunks were emitted.
  experimental: { cssChunking: false },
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

export default nextConfig;
