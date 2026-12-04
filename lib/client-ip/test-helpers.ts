import { clientIpHeaderName } from "./header";

/**
 * Test-only: the headers server.mjs would add for a request from `ip`. Use it
 * when a test calls Better Auth directly and needs a per-client rate-limit
 * bucket. It returns the same internal header name lib/auth.ts was configured
 * with, as long as both are loaded in the same module graph.
 */
export function clientIpHeaders(ip: string): Record<string, string> {
  return { [clientIpHeaderName()]: ip };
}
