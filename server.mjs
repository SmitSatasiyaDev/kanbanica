// @ts-check
/**
 * Production server: `pnpm start` and the Docker image run `node server.mjs`
 * instead of `next start`.
 *
 * It does what `next start` does (same PORT handling, listens on every
 * interface, same signal handling and exit codes) plus one thing Next.js
 * cannot: it sees each request's real TCP peer. From the peer and the
 * forwarded headers of trusted proxies it works out the client IP
 * (lib/client-ip/resolve.mjs) and passes it to the app on an internal header
 * whose name is random per process. Any client-sent copy of that header is
 * deleted first, and Better Auth reads nothing else (lib/auth.ts), so a
 * client cannot choose its own rate-limit bucket.
 *
 * Plain ESM on purpose: it runs without a TypeScript loader, so it imports
 * only `node:*`, `next`, and the self-contained `.mjs` files in
 * lib/client-ip/ by relative path.
 */
import { createServer } from "node:http";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createCloudflareRangeStore,
  startCloudflareRefresh,
} from "./lib/client-ip/cloudflare-ranges.mjs";
import { warnLegacyClientIpEnv } from "./lib/client-ip/legacy-env.mjs";
import { createTrustedRanges } from "./lib/client-ip/ranges.mjs";
import {
  createClientIpHeaderName,
  createClientIpListener,
} from "./lib/client-ip/request-listener.mjs";
import { resolveClientIp } from "./lib/client-ip/resolve.mjs";

/** How long open connections (e.g. SSE streams) get to finish on shutdown. */
const SHUTDOWN_GRACE_MS = 10_000;

// Same default as `next start`, which sets it before loading Next.js.
/** @type {Record<string, string | undefined>} */ (process.env).NODE_ENV ||=
  "production";

const port = parsePort(process.env.PORT);
const dir = dirname(fileURLToPath(import.meta.url));

// Publish the internal header name before Next.js loads any app code:
// lib/client-ip/header.ts reads it when lib/auth.ts builds its config.
const headerName = createClientIpHeaderName();
/** @type {{ __kanbanicaClientIpHeader?: string }} */ (
  globalThis
).__kanbanicaClientIpHeader = headerName;

warnLegacyClientIpEnv(process.env);

const cloudflare = createCloudflareRangeStore();
const ranges = createTrustedRanges(cloudflare);

const { default: next } = await import("next");
// No hostname, like `next start` (it ignores HOSTNAME). The port is passed
// because Next.js builds absolute URLs from it.
const app = next({ dev: false, dir, port });
await app.prepare();

const server = createServer(
  createClientIpListener({
    handle: app.getRequestHandler(),
    headerName,
    resolve: (input) => resolveClientIp({ ...input, ranges }),
  })
);

await new Promise((resolve, reject) => {
  server.once("error", reject);
  // No host: Node listens on every interface, IPv6 and IPv4 (dual-stack),
  // exactly like `next start`. The container's published port and its
  // HEALTHCHECK on 127.0.0.1 depend on that.
  server.listen(port, () => {
    server.off("error", reject);
    resolve(undefined);
  });
});

const stopCloudflareRefresh = startCloudflareRefresh(cloudflare);

console.log(`[server] Ready on port ${port}`);

let shuttingDown = false;

/** @param {"SIGINT" | "SIGTERM"} signal */
function shutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  stopCloudflareRefresh();

  // Stop accepting connections and let requests in flight finish. Long-lived
  // ones such as SSE streams would hold this open forever, so cut them after
  // the grace period.
  const forceClose = setTimeout(() => {
    server.closeAllConnections();
  }, SHUTDOWN_GRACE_MS);
  forceClose.unref();

  server.close(async (error) => {
    clearTimeout(forceClose);
    if (error) {
      console.error(error);
    }
    try {
      await app.close();
    } catch (closeError) {
      console.error(closeError);
    }
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

/**
 * `PORT` as `next start` reads it: a non-negative integer, 3000 when unset.
 *
 * @param {string | undefined} value
 * @returns {number}
 */
function parsePort(value) {
  if (value === undefined || value === "") {
    return 3000;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`PORT must be a non-negative number (got "${value}")`);
  }
  return parsed;
}
