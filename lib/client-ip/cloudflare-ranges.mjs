// @ts-check
import { BlockList, isIP } from "node:net";
import {
  clearTimeout as nodeClearTimeout,
  setTimeout as nodeSetTimeout,
} from "node:timers";

/**
 * Cloudflare's published edge ranges: a built-in snapshot, a store holding the
 * current list, and a once-a-day refresh from Cloudflare's public API.
 *
 * Plain ESM with JSDoc types: `server.mjs` imports this directly at runtime,
 * so it may only import `node:*` builtins and sibling `.mjs` files.
 */

/**
 * @typedef {object} CloudflareRanges
 * @property {readonly string[]} ipv4 IPv4 CIDR ranges.
 * @property {readonly string[]} ipv6 IPv6 CIDR ranges.
 * @property {string | null} etag The API's etag for this list, when known.
 */

/**
 * @typedef {(url: string, init: RequestInit) => Promise<Response>} FetchLike
 */

/** @typedef {{ unref(): unknown }} TimerHandle */

/**
 * @typedef {{
 *   setTimeout(fn: () => void, ms: number): TimerHandle;
 *   clearTimeout(handle: TimerHandle): void;
 * }} Timers
 */

/**
 * The lists Cloudflare published on 2026-12-02 (https://www.cloudflare.com/ips/,
 * identical to the API response with this etag). Used until the first
 * successful refresh, and for good when the API cannot be reached.
 */
export const CLOUDFLARE_SNAPSHOT = Object.freeze({
  date: "2026-12-02",
  etag: "38f79d050aa027e3be3865e495dcc9bc",
  ipv4: Object.freeze([
    "173.245.48.0/20",
    "103.21.244.0/22",
    "103.22.200.0/22",
    "103.31.4.0/22",
    "141.101.64.0/18",
    "108.162.192.0/18",
    "190.93.240.0/20",
    "188.114.96.0/20",
    "197.234.240.0/22",
    "198.41.128.0/17",
    "162.158.0.0/15",
    "104.16.0.0/13",
    "104.24.0.0/14",
    "172.64.0.0/13",
    "131.0.72.0/22",
  ]),
  ipv6: Object.freeze([
    "2400:cb00::/32",
    "2606:4700::/32",
    "2803:f800::/32",
    "2405:b500::/32",
    "2405:8100::/32",
    "2a06:98c0::/29",
    "2c0f:f248::/32",
  ]),
});

const CLOUDFLARE_IPS_URL = "https://api.cloudflare.com/client/v4/ips";
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ENTRIES = 500;
const MAX_BODY_BYTES = 64 * 1024;
const BODY_TOO_LARGE = "response body is larger than 64 KiB";
const PREFIX_LENGTH = /^(?:0|[1-9]\d{0,2})$/u;

/**
 * The widest range a refreshed list may hold. Cloudflare's widest today are
 * /13 (IPv4) and /29 (IPv6); a wider range would trust large blocks of
 * ordinary client addresses.
 */
const MIN_PREFIX = { 4: 12, 6: 24 };

/**
 * IPv4 blocks that are never Cloudflare edge addresses. A refreshed IPv4 range
 * may not overlap any of them: trusting them as Cloudflare would let private,
 * CGNAT, multicast, documentation or other special-purpose peers choose their
 * IP via CF-Connecting-IP.
 *
 * @type {ReadonlyArray<readonly [string, number]>}
 */
const RESERVED_IPV4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];
const reservedIpv4 = new BlockList();
for (const [network, prefix] of RESERVED_IPV4) {
  reservedIpv4.addSubnet(network, prefix, "ipv4");
}

/**
 * Refreshed IPv6 ranges must lie inside global unicast 2000::/3. This rules
 * out ::/0, IPv4-mapped ::ffff:0:0/96 (BlockList matches IPv4 addresses
 * against it), ::/96, 64:ff9b::/96, fc00::/7, fe80::/10, ::1 and multicast.
 */
const globalUnicastIpv6 = new BlockList();
globalUnicastIpv6.addSubnet("2000::", 3, "ipv6");

/**
 * Special-purpose blocks inside 2000::/3 that hold real clients (Teredo, 6to4)
 * or are never routed (documentation, the retired 6bone). A refreshed IPv6
 * range may not overlap any of them. 2001::/23 is IANA's special-purpose
 * protocol block: Teredo 2001::/32, benchmarking 2001:2::/48, AMT 2001:3::/32,
 * ORCHIDv2 2001:20::/28 and others.
 *
 * @type {ReadonlyArray<readonly [string, number]>}
 */
const RESERVED_IPV6 = [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3ffe::", 16],
  ["3fff::", 20],
];
const reservedIpv6 = new BlockList();
for (const [network, prefix] of RESERVED_IPV6) {
  reservedIpv6.addSubnet(network, prefix, "ipv6");
}

/**
 * @param {readonly string[]} cidrs
 * @param {"ipv4" | "ipv6"} family
 * @param {BlockList} list
 */
function addSubnets(cidrs, family, list) {
  for (const cidr of cidrs) {
    const slash = cidr.indexOf("/");
    list.addSubnet(cidr.slice(0, slash), Number(cidr.slice(slash + 1)), family);
  }
}

/**
 * Holds the current Cloudflare list. `set` swaps the list and its BlockList
 * together, so readers always see one complete list.
 *
 * @param {CloudflareRanges} [initial]
 */
export function createCloudflareRangeStore(initial = CLOUDFLARE_SNAPSHOT) {
  /** @type {CloudflareRanges} */
  let current = Object.freeze({
    ipv4: Object.freeze([...initial.ipv4]),
    ipv6: Object.freeze([...initial.ipv6]),
    etag: initial.etag ?? null,
  });
  let list = new BlockList();
  addSubnets(current.ipv4, "ipv4", list);
  addSubnets(current.ipv6, "ipv6", list);

  return {
    /** @returns {CloudflareRanges} */
    get: () => current,
    /** @returns {BlockList} */
    blockList: () => list,
    /** @param {CloudflareRanges} ranges */
    set(ranges) {
      const next = Object.freeze({
        ipv4: Object.freeze([...ranges.ipv4]),
        ipv6: Object.freeze([...ranges.ipv6]),
        etag: ranges.etag ?? null,
      });
      const nextList = new BlockList();
      addSubnets(next.ipv4, "ipv4", nextList);
      addSubnets(next.ipv6, "ipv6", nextList);
      current = next;
      list = nextList;
    },
  };
}

/** @typedef {ReturnType<typeof createCloudflareRangeStore>} CloudflareRangeStore */

/**
 * @param {string} address A valid IPv4 address.
 * @returns {number}
 */
function ipv4ToNumber(address) {
  return address
    .split(".")
    .reduce((total, octet) => total * 256 + Number(octet), 0);
}

/**
 * @param {number} value
 * @returns {string}
 */
function numberToIpv4(value) {
  return [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]
    .map(String)
    .join(".");
}

/**
 * True when the IPv4 range `address/prefix` overlaps no reserved block: neither
 * its (masked) network address nor its last address is reserved, and it does
 * not contain a reserved block (8.0.0.0/5 contains 10.0.0.0/8).
 *
 * @param {string} address
 * @param {number} prefix
 * @returns {boolean}
 */
function isPublicIpv4Range(address, prefix) {
  const size = 2 ** (32 - prefix);
  const network = Math.floor(ipv4ToNumber(address) / size) * size;
  const first = numberToIpv4(network);
  if (
    reservedIpv4.check(first, "ipv4") ||
    reservedIpv4.check(numberToIpv4(network + size - 1), "ipv4")
  ) {
    return false;
  }
  const candidate = new BlockList();
  candidate.addSubnet(first, prefix, "ipv4");
  return !RESERVED_IPV4.some(([reserved]) => candidate.check(reserved, "ipv4"));
}

/**
 * True when the IPv6 range `address/prefix` lies inside 2000::/3 and overlaps
 * no reserved IPv6 block. Two CIDR ranges overlap only when one contains the
 * other: a reserved block containing the range also contains `address` (which
 * always lies inside its own range), and a range containing a reserved block
 * contains that block's network address. BlockList masks `address` itself.
 *
 * @param {string} address
 * @param {number} prefix
 * @returns {boolean}
 */
function isPublicIpv6Range(address, prefix) {
  // A prefix of /3 or more keeps the first 3 bits, so the given address
  // decides membership of 2000::/3 even when it is not masked.
  if (
    !globalUnicastIpv6.check(address, "ipv6") ||
    reservedIpv6.check(address, "ipv6")
  ) {
    return false;
  }
  const candidate = new BlockList();
  candidate.addSubnet(address, prefix, "ipv6");
  return !RESERVED_IPV6.some(([reserved]) => candidate.check(reserved, "ipv6"));
}

/**
 * True for a CIDR range of `family` that may be trusted as Cloudflare: /12 or
 * narrower and clear of reserved IPv4 blocks, or /24 or narrower inside IPv6
 * global unicast and clear of reserved IPv6 blocks.
 *
 * @param {unknown} value
 * @param {4 | 6} family
 * @returns {boolean}
 */
function isAllowedRange(value, family) {
  if (typeof value !== "string") {
    return false;
  }
  const parts = value.split("/");
  if (parts.length !== 2) {
    return false;
  }
  const [address, prefixText] = parts;
  if (
    address.includes("%") ||
    isIP(address) !== family ||
    !PREFIX_LENGTH.test(prefixText)
  ) {
    return false;
  }
  const prefix = Number(prefixText);
  if (prefix < MIN_PREFIX[family]) {
    return false;
  }
  if (family === 4) {
    return prefix <= 32 && isPublicIpv4Range(address, prefix);
  }
  return prefix <= 128 && isPublicIpv6Range(address, prefix);
}

/**
 * Reads a JSON body of at most 64 KiB. A larger declared Content-Length is
 * refused unread; otherwise reading stops as soon as the running total passes
 * the cap.
 *
 * @param {Response} response
 * @returns {Promise<unknown>}
 */
async function readJsonCapped(response) {
  if (Number(response.headers.get("content-length")) > MAX_BODY_BYTES) {
    await response.body?.cancel();
    throw new Error(BODY_TOO_LARGE);
  }
  if (!response.body) {
    throw new Error("response has no body");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  let chunk = await reader.read();
  while (!chunk.done && size + chunk.value.byteLength <= MAX_BODY_BYTES) {
    size += chunk.value.byteLength;
    text += decoder.decode(chunk.value, { stream: true });
    // biome-ignore lint/performance/noAwaitInLoops: stream chunks can only be read one after another
    chunk = await reader.read();
  }
  if (!chunk.done) {
    await reader.cancel();
    throw new Error(BODY_TOO_LARGE);
  }
  text += decoder.decode();
  return JSON.parse(text);
}

/**
 * @param {unknown} value
 * @param {4 | 6} family
 * @returns {string | null} An error message, or null when the list is valid.
 */
function checkList(value, family) {
  const name = family === 4 ? "ipv4_cidrs" : "ipv6_cidrs";
  if (!Array.isArray(value) || value.length === 0) {
    return `${name} is missing or empty`;
  }
  if (value.length > MAX_ENTRIES) {
    return `${name} has more than ${MAX_ENTRIES} entries`;
  }
  if (!value.every((entry) => isAllowedRange(entry, family))) {
    return `${name} holds an entry that is not a public IPv${family} CIDR range of /${MIN_PREFIX[family]} or narrower`;
  }
  return null;
}

/**
 * Validates a response body from https://api.cloudflare.com/client/v4/ips.
 * Anything unexpected is an error, so a broken or hostile response can never
 * replace a good list.
 *
 * @param {unknown} json
 * @returns {{ ok: true, ranges: CloudflareRanges } | { ok: false, error: string }}
 */
export function parseCloudflareResponse(json) {
  if (typeof json !== "object" || json === null) {
    return { ok: false, error: "response is not a JSON object" };
  }
  const body = /** @type {{ success?: unknown, result?: unknown }} */ (json);
  if (body.success !== true) {
    return { ok: false, error: "response does not report success" };
  }
  if (typeof body.result !== "object" || body.result === null) {
    return { ok: false, error: "response has no result" };
  }
  const result =
    /** @type {{ ipv4_cidrs?: unknown, ipv6_cidrs?: unknown, etag?: unknown }} */ (
      body.result
    );
  const error =
    checkList(result.ipv4_cidrs, 4) ?? checkList(result.ipv6_cidrs, 6);
  if (error) {
    return { ok: false, error };
  }
  return {
    ok: true,
    ranges: {
      ipv4: /** @type {string[]} */ (result.ipv4_cidrs),
      ipv6: /** @type {string[]} */ (result.ipv6_cidrs),
      etag: typeof result.etag === "string" ? result.etag : null,
    },
  };
}

/**
 * Fetches the current list once and swaps it into the store only when it is
 * valid. Never throws: on any failure the store keeps its last valid list.
 * Sends a plain GET with a generic User-Agent and nothing identifying.
 *
 * @param {CloudflareRangeStore} store
 * @param {{ fetch?: FetchLike, signal?: AbortSignal }} [options]
 *   `signal` defaults to a 10 second timeout.
 * @returns {Promise<{ updated: boolean, error?: string }>}
 */
export async function refreshCloudflareRanges(
  store,
  {
    fetch = globalThis.fetch,
    signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  } = {}
) {
  try {
    const response = await fetch(CLOUDFLARE_IPS_URL, {
      method: "GET",
      headers: { accept: "application/json", "user-agent": "kanbanica" },
      signal,
    });
    if (!response.ok) {
      return { updated: false, error: `HTTP ${response.status}` };
    }
    const parsed = parseCloudflareResponse(await readJsonCapped(response));
    if (!parsed.ok) {
      return { updated: false, error: parsed.error };
    }
    store.set(parsed.ranges);
    return { updated: true };
  } catch (error) {
    return {
      updated: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** @type {Timers} */
const NODE_TIMERS = {
  setTimeout: (fn, ms) => nodeSetTimeout(fn, ms),
  clearTimeout: (handle) =>
    nodeClearTimeout(/** @type {NodeJS.Timeout} */ (handle)),
};

/**
 * Refreshes the store after `initialDelayMs`, then every `intervalMs`. Timers
 * are unref'd so they never keep the process alive. A failure is logged once
 * per streak of failures; the next success ends the streak silently.
 *
 * @param {CloudflareRangeStore} store
 * @param {{
 *   intervalMs?: number,
 *   initialDelayMs?: number,
 *   fetch?: FetchLike,
 *   log?: { warn(message: string): void },
 *   timers?: Timers,
 * }} [options]
 * @returns {() => void} Stops the refresh and aborts a request in flight.
 */
export function startCloudflareRefresh(
  store,
  {
    intervalMs = 86_400_000,
    initialDelayMs = 60_000,
    fetch = globalThis.fetch,
    log = console,
    timers = NODE_TIMERS,
  } = {}
) {
  let stopped = false;
  let failing = false;
  /** @type {TimerHandle | undefined} */
  let timer;
  /** @type {AbortController | undefined} */
  let inFlight;

  /** @param {number} ms */
  function schedule(ms) {
    timer = timers.setTimeout(() => {
      void run();
    }, ms);
    timer.unref();
  }

  async function run() {
    timer = undefined;
    inFlight = new AbortController();
    const result = await refreshCloudflareRanges(store, {
      fetch,
      signal: AbortSignal.any([
        inFlight.signal,
        AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ]),
    });
    inFlight = undefined;
    if (stopped) {
      return;
    }
    if (result.updated) {
      failing = false;
    } else if (!failing) {
      failing = true;
      log.warn(
        `[client-ip] Cloudflare IP range refresh failed (${result.error}); keeping the current list. Further failures are not logged until a refresh succeeds.`
      );
    }
    schedule(intervalMs);
  }

  schedule(initialDelayMs);

  return () => {
    stopped = true;
    if (timer) {
      timers.clearTimeout(timer);
    }
    inFlight?.abort();
  };
}
