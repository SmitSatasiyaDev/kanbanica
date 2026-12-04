import type { Mock } from "vitest";
import { describe, expect, it, vi } from "vitest";
import {
  CLOUDFLARE_SNAPSHOT,
  createCloudflareRangeStore,
  parseCloudflareResponse,
  refreshCloudflareRanges,
  startCloudflareRefresh,
} from "./cloudflare-ranges.mjs";
import { createTrustedRanges } from "./ranges.mjs";
import { resolveClientIp } from "./resolve.mjs";

const SNAPSHOT_V4 = [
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
];
const SNAPSHOT_V6 = [
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
];

// A valid refreshed list that differs from the snapshot.
const NEW_V4 = ["45.64.0.0/16"];
const NEW_V6 = ["2a10:50c0::/29"];
const NEW_V4_PROBE = "45.64.0.1";

function apiBody(overrides: Record<string, unknown> = {}) {
  return {
    result: { ipv4_cidrs: NEW_V4, ipv6_cidrs: NEW_V6, etag: "new-etag" },
    success: true,
    errors: [],
    messages: [],
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fetchReturning(response: Response | (() => Promise<Response>)) {
  return vi.fn(
    (_url: string | URL | Request, _init?: RequestInit): Promise<Response> =>
      typeof response === "function" ? response() : Promise.resolve(response)
  );
}

/** A store plus a ranges view, to check what callers actually see. */
function setup() {
  const store = createCloudflareRangeStore();
  const ranges = createTrustedRanges(store);
  return { store, ranges };
}

function expectSnapshotKept(
  store: ReturnType<typeof createCloudflareRangeStore>,
  ranges: ReturnType<typeof createTrustedRanges>
) {
  expect(store.get().ipv4).toEqual(SNAPSHOT_V4);
  expect(store.get().ipv6).toEqual(SNAPSHOT_V6);
  expect(ranges.isCloudflare("104.16.0.1")).toBe(true);
  expect(ranges.isCloudflare(NEW_V4_PROBE)).toBe(false);
}

describe("CLOUDFLARE_SNAPSHOT", () => {
  it("holds the published 2026-12-02 lists", () => {
    expect(CLOUDFLARE_SNAPSHOT).toEqual({
      date: "2026-12-02",
      etag: "38f79d050aa027e3be3865e495dcc9bc",
      ipv4: SNAPSHOT_V4,
      ipv6: SNAPSHOT_V6,
    });
  });
});

describe("createCloudflareRangeStore", () => {
  it("starts from the snapshot", () => {
    const { store, ranges } = setup();
    expect(store.get()).toEqual({
      ipv4: SNAPSHOT_V4,
      ipv6: SNAPSHOT_V6,
      etag: CLOUDFLARE_SNAPSHOT.etag,
    });
    expect(ranges.isCloudflare("131.0.72.1")).toBe(true);
    expect(ranges.isCloudflare("2c0f:f248::1")).toBe(true);
  });

  it("swaps the whole list on set", () => {
    const { store, ranges } = setup();
    store.set({ ipv4: NEW_V4, ipv6: NEW_V6, etag: "e" });
    expect(store.get()).toEqual({ ipv4: NEW_V4, ipv6: NEW_V6, etag: "e" });
    expect(ranges.isCloudflare(NEW_V4_PROBE)).toBe(true);
    expect(ranges.isCloudflare("104.16.0.1")).toBe(false);
  });
});

describe("parseCloudflareResponse", () => {
  it("accepts a valid response", () => {
    expect(parseCloudflareResponse(apiBody())).toEqual({
      ok: true,
      ranges: { ipv4: NEW_V4, ipv6: NEW_V6, etag: "new-etag" },
    });
  });

  it("accepts a response without an etag", () => {
    const body = apiBody({
      result: { ipv4_cidrs: NEW_V4, ipv6_cidrs: NEW_V6 },
    });
    expect(parseCloudflareResponse(body)).toEqual({
      ok: true,
      ranges: { ipv4: NEW_V4, ipv6: NEW_V6, etag: null },
    });
  });

  it.each([
    ["null", null],
    ["a string", "nope"],
    ["success: false", apiBody({ success: false })],
    ["success missing", apiBody({ success: undefined })],
    ["success truthy but not true", apiBody({ success: "true" })],
    ["result missing", apiBody({ result: undefined })],
    [
      "empty ipv4 list",
      apiBody({ result: { ipv4_cidrs: [], ipv6_cidrs: NEW_V6 } }),
    ],
    [
      "empty ipv6 list",
      apiBody({ result: { ipv4_cidrs: NEW_V4, ipv6_cidrs: [] } }),
    ],
    [
      "ipv4 list not an array",
      apiBody({ result: { ipv4_cidrs: "1.0.0.0/8", ipv6_cidrs: NEW_V6 } }),
    ],
    [
      "more than 500 entries",
      apiBody({
        result: {
          ipv4_cidrs: Array.from(
            { length: 501 },
            (_, i) => `11.${i >> 8}.${i & 255}.0/24`
          ),
          ipv6_cidrs: NEW_V6,
        },
      }),
    ],
    [
      "prefix too long",
      apiBody({ result: { ipv4_cidrs: ["1.2.3.0/33"], ipv6_cidrs: NEW_V6 } }),
    ],
    [
      "no prefix",
      apiBody({ result: { ipv4_cidrs: ["1.2.3.4"], ipv6_cidrs: NEW_V6 } }),
    ],
    [
      "not an address",
      apiBody({
        result: { ipv4_cidrs: ["example.com/24"], ipv6_cidrs: NEW_V6 },
      }),
    ],
    [
      "non-string entry",
      apiBody({ result: { ipv4_cidrs: [42], ipv6_cidrs: NEW_V6 } }),
    ],
    [
      "IPv6 prefix too long",
      apiBody({
        result: { ipv4_cidrs: NEW_V4, ipv6_cidrs: ["2001:db8::/129"] },
      }),
    ],
    [
      "IPv6 zone id",
      apiBody({
        result: { ipv4_cidrs: NEW_V4, ipv6_cidrs: ["fe80::%eth0/64"] },
      }),
    ],
    [
      "IPv6 entry in the IPv4 list",
      apiBody({
        result: { ipv4_cidrs: ["2001:db8::/32"], ipv6_cidrs: NEW_V6 },
      }),
    ],
    [
      "IPv4 entry in the IPv6 list",
      apiBody({
        result: { ipv4_cidrs: NEW_V4, ipv6_cidrs: ["198.18.0.0/15"] },
      }),
    ],
  ])("rejects %s", (_label, body) => {
    const parsed = parseCloudflareResponse(body);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toEqual(expect.any(String));
    }
  });

  it("accepts exactly 500 entries", () => {
    const ipv4 = Array.from(
      { length: 500 },
      (_, i) => `11.${i >> 8}.${i & 255}.0/24`
    );
    const parsed = parseCloudflareResponse(
      apiBody({ result: { ipv4_cidrs: ipv4, ipv6_cidrs: NEW_V6 } })
    );
    expect(parsed.ok).toBe(true);
  });
});

describe("refreshCloudflareRanges", () => {
  it("swaps in a valid list", async () => {
    const { store, ranges } = setup();
    const fetch = fetchReturning(jsonResponse(apiBody()));

    await expect(refreshCloudflareRanges(store, { fetch })).resolves.toEqual({
      updated: true,
    });

    expect(store.get()).toEqual({
      ipv4: NEW_V4,
      ipv6: NEW_V6,
      etag: "new-etag",
    });
    expect(ranges.isCloudflare(NEW_V4_PROBE)).toBe(true);
    expect(ranges.isCloudflare("104.16.0.1")).toBe(false);
  });

  it("sends one plain GET with a generic User-Agent and a timeout signal", async () => {
    const { store } = setup();
    const fetch = fetchReturning(jsonResponse(apiBody()));

    await refreshCloudflareRanges(store, { fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.cloudflare.com/client/v4/ips");
    expect(init?.method ?? "GET").toBe("GET");
    expect(new Headers(init?.headers).get("user-agent")).toBe("kanbanica");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("passes the caller's signal to fetch", async () => {
    const { store } = setup();
    const fetch = fetchReturning(jsonResponse(apiBody()));
    const controller = new AbortController();

    await refreshCloudflareRanges(store, { fetch, signal: controller.signal });

    expect(fetch.mock.calls[0][1]?.signal).toBe(controller.signal);
  });

  it.each([
    ["success: false", () => jsonResponse(apiBody({ success: false }))],
    [
      "empty arrays",
      () =>
        jsonResponse(apiBody({ result: { ipv4_cidrs: [], ipv6_cidrs: [] } })),
    ],
    [
      "a bad CIDR",
      () =>
        jsonResponse(
          apiBody({
            result: { ipv4_cidrs: ["1.2.3.0/40"], ipv6_cidrs: NEW_V6 },
          })
        ),
    ],
    [
      "the wrong family",
      () =>
        jsonResponse(
          apiBody({ result: { ipv4_cidrs: NEW_V6, ipv6_cidrs: NEW_V4 } })
        ),
    ],
    ["a non-200 status", () => jsonResponse(apiBody(), 500)],
    ["a body that is not JSON", () => new Response("<html>", { status: 200 })],
  ])("keeps the last list on %s", async (_label, makeResponse) => {
    const { store, ranges } = setup();
    const fetch = fetchReturning(() => Promise.resolve(makeResponse()));

    const result = await refreshCloudflareRanges(store, { fetch });

    expect(result.updated).toBe(false);
    expect(result.error).toEqual(expect.any(String));
    expectSnapshotKept(store, ranges);
  });

  it("keeps the last list on a network error", async () => {
    const { store, ranges } = setup();
    const fetch = fetchReturning(() =>
      Promise.reject(new TypeError("fetch failed"))
    );

    const result = await refreshCloudflareRanges(store, { fetch });

    expect(result).toEqual({
      updated: false,
      error: expect.stringContaining("fetch failed"),
    });
    expectSnapshotKept(store, ranges);
  });

  it("keeps the last list on a timeout", async () => {
    const { store, ranges } = setup();
    // A server that never answers: the request only ends when the signal aborts.
    const fetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit): Promise<Response> =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason)
          );
        })
    );

    const result = await refreshCloudflareRanges(store, {
      fetch,
      signal: AbortSignal.timeout(10),
    });

    expect(result.updated).toBe(false);
    expect(result.error).toEqual(expect.any(String));
    expectSnapshotKept(store, ranges);
  });

  it("keeps a previously refreshed list when a later refresh fails", async () => {
    const { store } = setup();
    await refreshCloudflareRanges(store, {
      fetch: fetchReturning(jsonResponse(apiBody())),
    });

    await refreshCloudflareRanges(store, {
      fetch: fetchReturning(jsonResponse(apiBody({ success: false }))),
    });

    expect(store.get().ipv4).toEqual(NEW_V4);
  });
});

// A refreshed list is trusted to say which peers may set CF-Connecting-IP, so
// a list that covers ordinary or reserved addresses would let any client pick
// its own IP. Each case is checked end to end: the refresh is refused, and a
// forged CF-Connecting-IP from an address the bad list covers is not believed.
describe("refresh rejects lists that would trust non-Cloudflare addresses", () => {
  const FORGED = "6.6.6.6";

  it.each([
    // IPv6 outside global unicast 2000::/3.
    ["::/0", [], ["::/0"], "2001:4860::8888"],
    [
      "IPv4-mapped ::ffff:0.0.0.0/96 (matches every IPv4)",
      [],
      ["::ffff:0.0.0.0/96"],
      "8.8.8.8",
    ],
    ["IPv4-mapped ::ffff:0:0/96", [], ["::ffff:0:0/96"], "8.8.8.8"],
    ["IPv4-compatible ::/96", [], ["::/96"], "::808:808"],
    ["NAT64 64:ff9b::/96", [], ["64:ff9b::/96"], "64:ff9b::808:808"],
    ["unique local fc00::/7", [], ["fc00::/7"], "fd00::1"],
    ["link-local fe80::/10", [], ["fe80::/10"], "fe80::1"],
    ["loopback ::1/128", [], ["::1/128"], "::1"],
    ["multicast ff00::/8", [], ["ff00::/8"], "ff02::1"],
    // IPv6 special-purpose space inside 2000::/3 that holds real clients.
    ["Teredo 2001::/32", [], ["2001::/32"], "2001:0:4136:e378::1"],
    ["a block inside Teredo", [], ["2001:0:4136::/48"], "2001:0:4136::1"],
    ["a block containing Teredo", [], ["2001::/24"], "2001:0:4136:e378::1"],
    // The rest of the IANA special-purpose block 2001::/23.
    ["benchmarking 2001:2::/48", [], ["2001:2::/48"], "2001:2::1"],
    ["AMT 2001:3::/32", [], ["2001:3::/32"], "2001:3::1"],
    ["ORCHIDv2 2001:20::/28", [], ["2001:20::/28"], "2001:20::1"],
    // The retired 6bone 3ffe::/16.
    ["6bone 3ffe::/24", [], ["3ffe::/24"], "3ffe::1"],
    ["documentation 2001:db8::/32", [], ["2001:db8::/32"], "2001:db8::1"],
    ["a block inside 2001:db8::/32", [], ["2001:db8:1::/48"], "2001:db8:1::1"],
    ["a block containing 2001:db8::/32", [], ["2001:d00::/24"], "2001:db8::1"],
    ["6to4 2002::/16", [], ["2002::/16"], "2002:808:808::1"],
    ["a block inside 6to4", [], ["2002:808::/32"], "2002:808:808::1"],
    ["documentation 3fff::/20", [], ["3fff::/20"], "3fff::1"],
    ["a block inside 3fff::/20", [], ["3fff:100::/24"], "3fff:100::1"],
    // Too wide.
    ["IPv6 2000::/16", [], ["2000::/16"], "2000::1"],
    ["IPv6 wider than /24", [], ["2400::/23"], "2400:1ff::1"],
    ["IPv4 0.0.0.0/0", ["0.0.0.0/0"], [], "8.8.8.8"],
    ["a public IPv4 /8", ["8.0.0.0/8"], [], "8.8.8.8"],
    ["IPv4 wider than /12", ["8.0.0.0/11"], [], "8.8.8.8"],
    // IPv4 reserved blocks, whole.
    ["0.0.0.0/8", ["0.0.0.0/8"], [], "0.1.2.3"],
    ["10.0.0.0/8", ["10.0.0.0/8"], [], "10.0.0.1"],
    ["100.64.0.0/10", ["100.64.0.0/10"], [], "100.64.0.5"],
    ["127.0.0.0/8", ["127.0.0.0/8"], [], "127.0.0.1"],
    ["169.254.0.0/16", ["169.254.0.0/16"], [], "169.254.169.254"],
    ["172.16.0.0/12", ["172.16.0.0/12"], [], "172.17.0.1"],
    ["192.168.0.0/16", ["192.168.0.0/16"], [], "192.168.1.50"],
    ["224.0.0.0/4", ["224.0.0.0/4"], [], "224.0.0.1"],
    ["240.0.0.0/4", ["240.0.0.0/4"], [], "240.16.0.1"],
    // IPv4 special-purpose and documentation blocks, whole.
    ["192.0.0.0/24", ["192.0.0.0/24"], [], "192.0.0.9"],
    ["192.0.2.0/24", ["192.0.2.0/24"], [], "192.0.2.1"],
    ["198.18.0.0/15", ["198.18.0.0/15"], [], "198.18.0.1"],
    ["198.51.100.0/24", ["198.51.100.0/24"], [], "198.51.100.9"],
    ["203.0.113.0/24", ["203.0.113.0/24"], [], "203.0.113.7"],
    ["192.88.99.0/24", ["192.88.99.0/24"], [], "192.88.99.1"],
    // IPv4 partial overlaps.
    ["a block inside 10/8", ["10.1.0.0/16"], [], "10.1.2.3"],
    ["a block inside 172.16/12", ["172.16.5.0/24"], [], "172.16.5.9"],
    ["a block inside 224/4", ["239.0.0.0/12"], [], "239.1.2.3"],
    ["a block inside 240/4", ["255.255.255.0/24"], [], "255.255.255.1"],
    ["a block inside 198.18/15", ["198.19.0.0/16"], [], "198.19.0.1"],
    [
      "a block containing 169.254/16",
      ["169.240.0.0/12"],
      [],
      "169.254.169.254",
    ],
    ["a block containing 192.168/16", ["192.160.0.0/12"], [], "192.168.1.50"],
    ["a block containing 198.18/15", ["198.16.0.0/12"], [], "198.18.0.1"],
    [
      "an unmasked address whose network contains 169.254/16",
      ["169.255.0.0/12"],
      [],
      "169.254.169.254",
    ],
    // Also wider than /12, so the prefix minimum rejects them too.
    ["a block containing 100.64/10", ["100.0.0.0/8"], [], "100.64.0.5"],
    ["a block containing 10/8", ["8.0.0.0/5"], [], "10.0.0.1"],
  ])("%s", async (_label, badV4, badV6, probe) => {
    const store = createCloudflareRangeStore();
    const ranges = createTrustedRanges(store);
    const body = apiBody({
      result: {
        ipv4_cidrs: [...NEW_V4, ...badV4],
        ipv6_cidrs: [...NEW_V6, ...badV6],
      },
    });

    const result = await refreshCloudflareRanges(store, {
      fetch: fetchReturning(jsonResponse(body)),
    });

    expect(result.updated).toBe(false);
    expectSnapshotKept(store, ranges);
    expect(
      resolveClientIp({ peer: probe, cfConnectingIp: FORGED, ranges }).ip
    ).not.toBe(FORGED);
  });

  it("does not trust a 6to4 peer after refusing a 2002::/16 refresh", async () => {
    const store = createCloudflareRangeStore();
    const ranges = createTrustedRanges(store);
    const body = apiBody({
      result: { ipv4_cidrs: NEW_V4, ipv6_cidrs: [...NEW_V6, "2002::/16"] },
    });

    const result = await refreshCloudflareRanges(store, {
      fetch: fetchReturning(jsonResponse(body)),
    });

    expect(result.updated).toBe(false);
    expect(
      resolveClientIp({
        peer: "2002:808:808::1",
        cfConnectingIp: FORGED,
        ranges,
      })
    ).toEqual({ ip: "2002:808:808::1", via: "peer" });
  });

  it("still accepts the bundled snapshot", () => {
    const parsed = parseCloudflareResponse(
      apiBody({
        result: {
          ipv4_cidrs: CLOUDFLARE_SNAPSHOT.ipv4,
          ipv6_cidrs: CLOUDFLARE_SNAPSHOT.ipv6,
        },
      })
    );
    expect(parsed.ok).toBe(true);
  });

  it.each([
    ["the widest IPv4 prefix allowed (/12)", ["1.0.0.0/12"], NEW_V6],
    ["a single IPv4 address", ["1.1.1.1/32"], NEW_V6],
    ["the widest IPv6 prefix allowed (/24)", NEW_V4, ["2400:cb00::/24"]],
    ["a single IPv6 address", NEW_V4, ["2606:4700::1111/128"]],
    ["IPv4 next to a reserved block", ["11.0.0.0/12", "9.240.0.0/12"], NEW_V6],
    ["IPv6 next to 6to4", NEW_V4, ["2003::/24"]],
  ])("accepts %s", (_label, ipv4, ipv6) => {
    const parsed = parseCloudflareResponse(
      apiBody({ result: { ipv4_cidrs: ipv4, ipv6_cidrs: ipv6 } })
    );
    expect(parsed.ok).toBe(true);
  });
});

describe("refresh caps the response body at 64 KiB", () => {
  const CAP = 64 * 1024;

  it("refuses a declared Content-Length over the cap without reading it", async () => {
    const { store, ranges } = setup();
    let pulled = false;
    // highWaterMark 0: the stream only pulls when someone reads it.
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled = true;
          controller.enqueue(
            new TextEncoder().encode(JSON.stringify(apiBody()))
          );
          controller.close();
        },
      },
      { highWaterMark: 0 }
    );
    const response = new Response(body, {
      status: 200,
      headers: { "content-length": String(CAP + 1) },
    });

    const result = await refreshCloudflareRanges(store, {
      fetch: fetchReturning(response),
    });

    expect(result.updated).toBe(false);
    expect(result.error).toContain("64 KiB");
    expect(pulled).toBe(false);
    expectSnapshotKept(store, ranges);
  });

  it("refuses an undeclared body that grows past the cap, and stops reading", async () => {
    const { store, ranges } = setup();
    const chunk = new Uint8Array(8 * 1024).fill(0x20); // JSON whitespace
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls > 1000) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
    });
    const response = new Response(body, { status: 200 });

    const result = await refreshCloudflareRanges(store, {
      fetch: fetchReturning(response),
    });

    expect(result.updated).toBe(false);
    expect(result.error).toContain("64 KiB");
    expect(pulls).toBeLessThan(20);
    expectSnapshotKept(store, ranges);
  });

  it("accepts a valid body just under the cap", async () => {
    const { store } = setup();
    const json = JSON.stringify(apiBody());
    const padded = json + " ".repeat(CAP - json.length);
    const response = new Response(padded, { status: 200 });

    const result = await refreshCloudflareRanges(store, {
      fetch: fetchReturning(response),
    });

    expect(result).toEqual({ updated: true });
    expect(store.get().ipv4).toEqual(NEW_V4);
  });
});

describe("startCloudflareRefresh", () => {
  type FakeTimer = {
    fn: () => void;
    ms: number;
    unref: Mock<() => FakeTimer>;
    cleared: boolean;
  };

  /** Hand-driven timers: tests fire them explicitly. */
  function fakeTimers() {
    const created: FakeTimer[] = [];
    return {
      created,
      timers: {
        setTimeout(fn: () => void, ms: number) {
          const timer: FakeTimer = {
            fn,
            ms,
            unref: vi.fn(() => timer),
            cleared: false,
          };
          created.push(timer);
          return timer;
        },
        clearTimeout(timer: FakeTimer) {
          timer.cleared = true;
        },
      },
      /** Fire the newest pending timer and let its refresh settle. */
      async fire() {
        const timer = created.at(-1);
        if (!timer || timer.cleared) {
          throw new Error("no pending timer");
        }
        timer.fn();
        await vi.waitFor(() => {
          if (created.at(-1) === timer) {
            throw new Error("refresh not settled");
          }
        });
      },
    };
  }

  function logger() {
    return { warn: vi.fn((_message: string) => undefined) };
  }

  it("waits the initial delay, then refreshes once per interval, with unref'd timers", async () => {
    const { store } = setup();
    const clock = fakeTimers();
    const fetch = fetchReturning(() =>
      Promise.resolve(jsonResponse(apiBody()))
    );
    const log = logger();

    const stop = startCloudflareRefresh(store, {
      fetch,
      log,
      timers: clock.timers,
    });

    expect(clock.created).toHaveLength(1);
    expect(clock.created[0].ms).toBe(60_000);
    expect(clock.created[0].unref).toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();

    await clock.fire();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(store.get().ipv4).toEqual(NEW_V4);
    expect(clock.created).toHaveLength(2);
    expect(clock.created[1].ms).toBe(86_400_000);
    expect(clock.created[1].unref).toHaveBeenCalled();

    await clock.fire();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(log.warn).not.toHaveBeenCalled();
    stop();
  });

  it("honours custom delays", () => {
    const { store } = setup();
    const clock = fakeTimers();
    const stop = startCloudflareRefresh(store, {
      fetch: fetchReturning(jsonResponse(apiBody())),
      log: logger(),
      timers: clock.timers,
      initialDelayMs: 5,
      intervalMs: 50,
    });
    expect(clock.created[0].ms).toBe(5);
    stop();
  });

  it("gives every request a timeout signal", async () => {
    const { store } = setup();
    const clock = fakeTimers();
    const fetch = fetchReturning(() =>
      Promise.resolve(jsonResponse(apiBody()))
    );
    const stop = startCloudflareRefresh(store, {
      fetch,
      log: logger(),
      timers: clock.timers,
    });

    await clock.fire();

    expect(fetch.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    stop();
  });

  it("warns once per failure streak and keeps the last list", async () => {
    const { store, ranges } = setup();
    const clock = fakeTimers();
    const responses = [
      () => jsonResponse(apiBody(), 503),
      () => jsonResponse(apiBody({ success: false })),
      () => jsonResponse(apiBody()),
      () => jsonResponse(apiBody(), 500),
    ];
    const fetch = fetchReturning(() => Promise.resolve(responses.shift()!()));
    const log = logger();
    const stop = startCloudflareRefresh(store, {
      fetch,
      log,
      timers: clock.timers,
    });

    await clock.fire(); // fails
    await clock.fire(); // fails again: same streak, no new warning
    expect(log.warn).toHaveBeenCalledTimes(1);
    expectSnapshotKept(store, ranges);

    await clock.fire(); // succeeds, ends the streak
    expect(store.get().ipv4).toEqual(NEW_V4);
    expect(log.warn).toHaveBeenCalledTimes(1);

    await clock.fire(); // fails: a new streak warns again
    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(store.get().ipv4).toEqual(NEW_V4);
    stop();
  });

  it("keeps running after a thrown network error", async () => {
    const { store } = setup();
    const clock = fakeTimers();
    const fetch = fetchReturning(() => Promise.reject(new Error("ECONNRESET")));
    const log = logger();
    const stop = startCloudflareRefresh(store, {
      fetch,
      log,
      timers: clock.timers,
    });

    await clock.fire();

    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0][0]).toContain("ECONNRESET");
    expect(clock.created).toHaveLength(2);
    stop();
  });

  it("stop clears the pending timer", () => {
    const { store } = setup();
    const clock = fakeTimers();
    const stop = startCloudflareRefresh(store, {
      fetch: fetchReturning(jsonResponse(apiBody())),
      log: logger(),
      timers: clock.timers,
    });

    stop();

    expect(clock.created[0].cleared).toBe(true);
  });

  it("stop during a request aborts it and schedules nothing more", async () => {
    const { store, ranges } = setup();
    const clock = fakeTimers();
    let signal: AbortSignal | undefined;
    const fetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit): Promise<Response> =>
        new Promise((_resolve, reject) => {
          signal = init?.signal ?? undefined;
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        })
    );
    const log = logger();
    const stop = startCloudflareRefresh(store, {
      fetch,
      log,
      timers: clock.timers,
    });

    clock.created[0].fn();
    expect(fetch).toHaveBeenCalledTimes(1);
    stop();
    await vi.waitFor(() => {
      expect(signal?.aborted).toBe(true);
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(clock.created).toHaveLength(1);
    expect(log.warn).not.toHaveBeenCalled();
    expectSnapshotKept(store, ranges);
  });
});
