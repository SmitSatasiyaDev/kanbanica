// @ts-check
import { BlockList, isIP } from "node:net";

/**
 * Trusted-hop ranges for client IP detection.
 *
 * Plain ESM with JSDoc types: `server.mjs` imports this directly at runtime,
 * so it may only import `node:*` builtins and sibling `.mjs` files.
 */

/**
 * Addresses that can only belong to infrastructure in front of the app: a
 * proxy on the same host, on a private network, or on a container network.
 * 100.64.0.0/10 (CGNAT) and 240.0.0.0/4 (Cloudflare's Pseudo IPv4) are
 * deliberately absent: those addresses can belong to real clients.
 *
 * @type {ReadonlyArray<readonly [string, number, "ipv4" | "ipv6"]>}
 */
const PRIVATE_SUBNETS = [
  ["127.0.0.0", 8, "ipv4"],
  ["10.0.0.0", 8, "ipv4"],
  ["172.16.0.0", 12, "ipv4"],
  ["192.168.0.0", 16, "ipv4"],
  ["169.254.0.0", 16, "ipv4"],
  ["::1", 128, "ipv6"],
  ["fe80::", 10, "ipv6"],
  ["fc00::", 7, "ipv6"],
];

const privateList = new BlockList();
for (const [network, prefix, family] of PRIVATE_SUBNETS) {
  privateList.addSubnet(network, prefix, family);
}

const MAPPED_PREFIX = "::ffff:";
const HEX_GROUP = /^[0-9a-f]{1,4}$/u;

/**
 * Parses one address into its canonical form: IPv4 as dotted decimal, IPv6 in
 * lowercase compressed form, and an IPv4-mapped IPv6 address (`::ffff:a.b.c.d`)
 * as plain IPv4. Ports, brackets, zone ids, CIDR suffixes, lists and empty
 * values are rejected.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function normalizeIp(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  const family = isIP(trimmed);
  if (family === 4) {
    return trimmed;
  }
  // isIP accepts a zone id ("fe80::1%eth0"); a zone id is never a client.
  if (family !== 6 || trimmed.includes("%")) {
    return null;
  }
  // The WHATWG URL parser serialises IPv6 hosts canonically (lowercase,
  // compressed, embedded IPv4 written as two hex groups).
  const canonical = new URL(`http://[${trimmed}]/`).hostname.slice(1, -1);
  if (!canonical.startsWith(MAPPED_PREFIX)) {
    return canonical;
  }
  const groups = canonical.slice(MAPPED_PREFIX.length).split(":");
  if (groups.length !== 2 || !groups.every((group) => HEX_GROUP.test(group))) {
    return canonical;
  }
  const high = Number.parseInt(groups[0], 16);
  const low = Number.parseInt(groups[1], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

/**
 * @param {BlockList} list
 * @param {string} ip
 * @returns {boolean}
 */
function contains(list, ip) {
  const family = isIP(ip);
  if (family === 0) {
    return false;
  }
  return list.check(ip, family === 4 ? "ipv4" : "ipv6");
}

/**
 * @typedef {object} TrustedRanges
 * @property {(ip: string) => boolean} isPrivate
 *   True for loopback, RFC 1918, link-local and unique-local addresses.
 * @property {(ip: string) => boolean} isCloudflare
 *   True for an address in Cloudflare's current published ranges.
 */

/**
 * Builds the trusted-hop checks. Both take an address already passed through
 * `normalizeIp`. The Cloudflare check reads `cloudflare.blockList()` on every
 * call, so a refreshed list is visible without rebuilding this object.
 *
 * @param {{ blockList(): BlockList }} cloudflare
 * @returns {TrustedRanges}
 */
export function createTrustedRanges(cloudflare) {
  return {
    isPrivate: (ip) => contains(privateList, ip),
    isCloudflare: (ip) => contains(cloudflare.blockList(), ip),
  };
}
