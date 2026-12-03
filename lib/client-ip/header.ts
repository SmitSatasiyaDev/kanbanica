import { createClientIpHeaderName } from "./request-listener.mjs";

/**
 * The internal request header that carries the client IP to Better Auth.
 *
 * `server.mjs` picks a random name per process, publishes it on `globalThis`
 * before Next.js loads any app code, and sets the header on every request
 * after deleting any client-sent copy. Only that server can therefore put a
 * value in it.
 *
 * Without server.mjs (`next dev`, `next start`, the worker, tests) nothing
 * sets the header, so this falls back to a random name nobody else knows.
 * Better Auth then finds no IP: in development and tests it uses 127.0.0.1,
 * in production every client shares one rate-limit bucket. Production warns
 * about that once.
 */

const published = globalThis as { __kanbanicaClientIpHeader?: unknown };

let fallback: string | undefined;
let warned = false;

export function clientIpHeaderName(): string {
  const name = published.__kanbanicaClientIpHeader;
  if (typeof name === "string" && name !== "") {
    return name;
  }
  fallback ??= createClientIpHeaderName();
  if (
    !warned &&
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    warned = true;
    console.warn(
      "[client-ip] The app was started without server.mjs, so client IPs are unknown and all clients share one auth rate-limit bucket. Start it with `pnpm start` (node server.mjs)."
    );
  }
  return fallback;
}
