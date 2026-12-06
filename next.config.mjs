import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // No `output: "standalone"` on purpose. The Docker image (see Dockerfile)
  // serves three roles from one build — web server, pg-boss worker, and the
  // migration job — so it needs the real source tree, db/migrations, and a real
  // node_modules, none of which a standalone bundle contains. It runs
  // `node server.mjs` (a thin custom server around Next.js that detects the
  // client IP) against .next instead.
  experimental: {
    // Next 15+ defaults the client Router Cache's staleTime for dynamic routes
    // to 0s, so navigating between any two dynamic routes re-fetches (and
    // re-renders) even a *shared* parent layout — e.g. app/(app)/[workspaceId]/
    // layout.tsx, which renders the sidebar, is dynamic (calls headers()).
    // Opening a task (/[workspaceId]/task/[taskId]) and closing it back to the
    // list therefore re-ran the sidebar's server render on every close,
    // reading as a one-time blink. 30s (the pre-15 default) lets the shared
    // layout reuse its already-rendered output across this kind of quick
    // back-and-forth; an explicit router.refresh() (realtime updates) still
    // always bypasses this cache regardless of staleTime.
    staleTimes: {
      dynamic: 30,
    },
  },
  // sharp loads its native binary dynamically based on platform/arch, so keep it
  // as a real require() against node_modules rather than letting Next.js bundle
  // it — the recommendation in sharp's own docs.
  serverExternalPackages: ["sharp"],
  turbopack: {
    root: resolve(__dirname),
  },
  transpilePackages: ["@emoji-mart/react"],
  // The legacy /admin panel now lives in Orbit. Every old URL redirects to its
  // Orbit page. 307 (permanent: false) on purpose: browsers cache 308 forever
  // and this map may change. Next passes the incoming query string through.
  // Order matters: first match wins. /api/admin is not affected (the sources
  // all start with /admin).
  async redirects() {
    return [
      {
        source: "/admin/login",
        missing: [{ type: "query", key: "next" }],
        destination: "/login?next=%2Forbit",
        permanent: false,
      },
      { source: "/admin/login", destination: "/login", permanent: false },
      { source: "/admin", destination: "/orbit", permanent: false },
      { source: "/admin/users", destination: "/orbit/users", permanent: false },
      {
        source: "/admin/users/:id",
        destination: "/orbit/users/:id",
        permanent: false,
      },
      {
        source: "/admin/workspaces",
        destination: "/orbit/workspaces",
        permanent: false,
      },
      {
        source: "/admin/workspaces/:id",
        destination: "/orbit/workspaces/:id",
        permanent: false,
      },
      {
        source: "/admin/analytics",
        destination: "/orbit/analytics",
        permanent: false,
      },
      {
        source: "/admin/audit-log",
        destination: "/orbit/audit-log",
        permanent: false,
      },
      {
        source: "/admin/tickets",
        destination: "/orbit/tickets",
        permanent: false,
      },
      {
        source: "/admin/tickets/:id",
        destination: "/orbit/tickets/:id",
        permanent: false,
      },
      {
        source: "/admin/help-center",
        destination: "/orbit/help-center",
        permanent: false,
      },
      { source: "/admin/:path*", destination: "/orbit", permanent: false },
    ];
  },
  // Always revalidate the service worker so a CDN (e.g. Cloudflare, which caches
  // .js by default) or the browser never serves a stale /sw.js after a deploy.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
