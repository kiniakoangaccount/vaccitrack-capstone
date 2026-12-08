import type { NextConfig } from "next";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL)
  : null;

const nextConfig: NextConfig = {
  typedRoutes: true,
  images: supabaseUrl
    ? {
        remotePatterns: [
          {
            protocol: supabaseUrl.protocol === "http:" ? "http" : "https",
            hostname: supabaseUrl.hostname,
          },
        ],
      }
    : undefined,
  async redirects() {
    return [
      {
        source: "/vaccitrack_super_hidden_admin",
        destination: "/lgu",
        permanent: true,
      },
      {
        source: "/vaccitrack_super_hidden_admin/:path*",
        destination: "/lgu/:path*",
        permanent: true,
      },
    ];
  },
  experimental: {
    serverActions: {
      // Registration submits a profile photo (up to 5MB, see MAX_PROFILE_PHOTO_BYTES in
      // register-account.ts) directly through a server action's FormData.
      // Next's default 1MB body limit silently rejects any real phone photo.
      bodySizeLimit: "6mb",
    },
  },
};

export default nextConfig;
