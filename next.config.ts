import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  // jsdom and libsql ship native/CommonJS internals that must not be bundled.
  serverExternalPackages: ["jsdom", "@libsql/client", "libsql"],
  // Migrations are read from disk at runtime; make sure serverless bundles ship them.
  outputFileTracingIncludes: {
    "/api/**": ["./drizzle/**/*"],
    "/r/**": ["./drizzle/**/*"],
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "i.ytimg.com" },
      { protocol: "https", hostname: "img.youtube.com" },
    ],
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
