// @ts-check
import { normalizeIp } from "./ranges.mjs";

/**
 * Finds the client IP of one request from the TCP peer and the forwarded
 * headers, believing a header only when every hop to its right is trusted.
 *
 * Plain ESM with JSDoc types: `server.mjs` imports this directly at runtime,
 * so it may only import `node:*` builtins and sibling `.mjs` files.
 */

/** @typedef {import("./ranges.mjs").TrustedRanges} TrustedRanges */

/**
 * @typedef {"peer" | "forwarded" | "cf-connecting-ip" | "last-trusted-hop" | "none"} ClientIpSource
 */

/** The most X-Forwarded-For entries one request may make us walk. */
const MAX_HOPS = 20;

/**
 * Walks from the TCP peer leftwards through X-Forwarded-For while the current
 * address is a trusted hop (private, or a Cloudflare edge):
 *
 * - On a Cloudflare address with a valid CF-Connecting-IP, that header is the
 *   client (`cf-connecting-ip`).
 * - The first address that is neither private nor Cloudflare is the client
 *   (`peer` when it is the peer itself, otherwise `forwarded`).
 * - When the chain ends, an entry is malformed, or 20 entries have been walked,
 *   the last trusted hop reached is returned (`last-trusted-hop`): a real
 *   proxy address, never an unchecked header value.
 * - A missing or invalid peer gives `{ ip: null, via: "none" }`.
 *
 * X-Real-IP, Forwarded, True-Client-IP and CF-Connecting-IPv6 are never read.
 *
 * @param {{
 *   peer: string | null | undefined,
 *   xForwardedFor?: string | string[],
 *   cfConnectingIp?: string | string[],
 *   ranges: TrustedRanges,
 * }} input
 * @returns {{ ip: string | null, via: ClientIpSource }}
 */
export function resolveClientIp({
  peer,
  xForwardedFor,
  cfConnectingIp,
  ranges,
}) {
  let current = normalizeIp(peer);
  if (current === null) {
    return { ip: null, via: "none" };
  }

  const header = Array.isArray(xForwardedFor)
    ? xForwardedFor.join(",")
    : xForwardedFor;
  const hops = header === undefined ? [] : header.split(",");

  let steps = 0;
  let answer = answerAt(current, "peer", cfConnectingIp, ranges);
  while (answer === null && steps < MAX_HOPS && hops.length > 0) {
    const next = normalizeIp(hops.pop());
    if (next === null) {
      break;
    }
    current = next;
    steps += 1;
    answer = answerAt(current, "forwarded", cfConnectingIp, ranges);
  }
  return answer ?? { ip: current, via: "last-trusted-hop" };
}

/**
 * The answer when the walk stands on `ip`, or null when `ip` is a trusted hop
 * the walk must step past.
 *
 * @param {string} ip
 * @param {"peer" | "forwarded"} via How `ip` was reached.
 * @param {string | string[] | undefined} cfConnectingIp
 * @param {TrustedRanges} ranges
 * @returns {{ ip: string, via: ClientIpSource } | null}
 */
function answerAt(ip, via, cfConnectingIp, ranges) {
  const cloudflare = ranges.isCloudflare(ip);
  if (cloudflare) {
    const forwarded = normalizeIp(cfConnectingIp);
    if (forwarded !== null) {
      return { ip: forwarded, via: "cf-connecting-ip" };
    }
  }
  if (cloudflare || ranges.isPrivate(ip)) {
    return null;
  }
  return { ip, via };
}
