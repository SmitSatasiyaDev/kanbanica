import { describe, expect, it } from "vitest";
import { createCloudflareRangeStore } from "./cloudflare-ranges.mjs";
import { createTrustedRanges, normalizeIp } from "./ranges.mjs";
import { resolveClientIp } from "./resolve.mjs";

// Addresses used throughout. All "public" ones are outside every trusted range.
const VISITOR = "203.0.113.7"; // the real visitor (TEST-NET-3)
const FORGED = "6.6.6.6"; // the value an attacker tries to make us believe
const ATTACKER = "198.51.100.9"; // the attacker's real address (TEST-NET-2)
const EDGE = "172.70.1.2"; // a Cloudflare edge address (172.64.0.0/13)
const EDGE_V6 = "2606:4700:10::ac43:1"; // a Cloudflare edge address (2606:4700::/32)
const LOOPBACK = "127.0.0.1"; // a proxy on the same host
const TRAEFIK = "172.18.0.5"; // a proxy container on a Docker network
const CLOUDFLARED = "172.20.0.3"; // cloudflared container on a Docker network

const ranges = createTrustedRanges(createCloudflareRangeStore());

function resolve(
  peer: string | undefined,
  xForwardedFor?: string | string[],
  cfConnectingIp?: string | string[]
) {
  return resolveClientIp({ peer, xForwardedFor, cfConnectingIp, ranges });
}

describe("normalizeIp", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    [" 203.0.113.7 ", "203.0.113.7"],
    ["::1", "::1"],
    ["2001:DB8:0:0:0:0:0:1", "2001:db8::1"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["::FFFF:127.0.0.1", "127.0.0.1"],
    ["::ffff:cb00:7107", "203.0.113.7"],
    ["0:0:0:0:0:ffff:a00:1", "10.0.0.1"],
  ])("normalises %s to %s", (input, expected) => {
    expect(normalizeIp(input)).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "unknown",
    "203.0.113.7:443",
    "[2001:db8::1]",
    "[2001:db8::1]:443",
    "fe80::1%eth0",
    "203.0.113.256",
    "010.0.0.1",
    "203.0.113.7, 10.0.0.1",
    "203.0.113.0/24",
  ])("rejects %j", (input) => {
    expect(normalizeIp(input)).toBeNull();
  });

  it("rejects a missing or non-string value", () => {
    expect(normalizeIp(undefined)).toBeNull();
    expect(normalizeIp(null)).toBeNull();
  });
});

describe("createTrustedRanges", () => {
  it.each([
    "127.0.0.1",
    "127.255.255.254",
    "::1",
    "10.0.0.1",
    "172.16.0.0",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "fe80::1",
    "febf::1",
    "fc00::1",
    "fd12:3456::1",
  ])("treats %s as private", (ip) => {
    expect(ranges.isPrivate(ip)).toBe(true);
  });

  it.each([
    "172.15.255.255",
    "172.32.0.0",
    "100.64.0.1",
    "100.127.255.254",
    "240.0.0.1",
    "255.255.255.255",
    "8.8.8.8",
    "::2",
    "fec0::1",
    "2001:db8::1",
    EDGE,
  ])("does not treat %s as private", (ip) => {
    expect(ranges.isPrivate(ip)).toBe(false);
  });

  it.each([EDGE, "104.16.0.1", "173.245.48.1", EDGE_V6, "2a06:98c0:3600::103"])(
    "treats %s as Cloudflare",
    (ip) => {
      expect(ranges.isCloudflare(ip)).toBe(true);
    }
  );

  it.each(["8.8.8.8", "10.0.0.1", "172.63.255.255", "2001:db8::1"])(
    "does not treat %s as Cloudflare",
    (ip) => {
      expect(ranges.isCloudflare(ip)).toBe(false);
    }
  );

  it("sees a Cloudflare list swapped in after it was created", () => {
    const store = createCloudflareRangeStore();
    const live = createTrustedRanges(store);
    expect(live.isCloudflare("45.64.0.1")).toBe(false);

    store.set({ ipv4: ["45.64.0.0/16"], ipv6: ["2a10:50c0::/29"], etag: "x" });

    expect(live.isCloudflare("45.64.0.1")).toBe(true);
    expect(live.isCloudflare("2a10:50c0::1")).toBe(true);
    expect(live.isCloudflare(EDGE)).toBe(false);
  });

  it("returns false for anything that is not an IP", () => {
    expect(ranges.isPrivate("localhost")).toBe(false);
    expect(ranges.isCloudflare("")).toBe(false);
  });
});

// One row per deployment in proxy-findings.md. "Honest" is a normal visitor;
// "forged" is a visitor who also sends `X-Forwarded-For: 6.6.6.6` and
// `CF-Connecting-IP: 6.6.6.6`, after the proxies in front have processed them.
// Behind Cloudflare a visitor-sent CF-Connecting-IP is rejected at the edge
// (error 1000), so in those rows the header holds the edge-set visitor value.
describe("deployment scenarios", () => {
  type Row = {
    name: string;
    peer: string;
    xff?: string;
    cf?: string;
    ip: string;
    via: string;
  };

  const rows: Row[] = [
    // 1. Caddy (default): an untrusted peer's XFF is replaced with [peer];
    // CF-Connecting-IP passes through untouched.
    {
      name: "Caddy, honest",
      peer: LOOPBACK,
      xff: VISITOR,
      ip: VISITOR,
      via: "forwarded",
    },
    {
      name: "Caddy, forged",
      peer: LOOPBACK,
      xff: VISITOR,
      cf: FORGED,
      ip: VISITOR,
      via: "forwarded",
    },
    // 2. Traefik v3 (default): untrusted peer's X-Forwarded-* are deleted, then
    // XFF = peer. CF-Connecting-IP passes through.
    {
      name: "Traefik, honest",
      peer: TRAEFIK,
      xff: VISITOR,
      ip: VISITOR,
      via: "forwarded",
    },
    {
      name: "Traefik, forged",
      peer: TRAEFIK,
      xff: VISITOR,
      cf: FORGED,
      ip: VISITOR,
      via: "forwarded",
    },
    // 3a. nginx with no X-Forwarded-For directive: nginx sets no XFF and passes
    // every client header. Unsupported setup (DEPLOYMENT.md requires the
    // directive): honest visitors collapse to the proxy address and a forged
    // XFF is believed.
    {
      name: "nginx (a) no directive, honest",
      peer: LOOPBACK,
      ip: LOOPBACK,
      via: "last-trusted-hop",
    },
    {
      name: "nginx (a) no directive, forged",
      peer: LOOPBACK,
      xff: FORGED,
      cf: FORGED,
      ip: FORGED,
      via: "forwarded",
    },
    // 3b. nginx `$proxy_add_x_forwarded_for`: appends $remote_addr.
    {
      name: "nginx (b) append, honest",
      peer: LOOPBACK,
      xff: VISITOR,
      ip: VISITOR,
      via: "forwarded",
    },
    {
      name: "nginx (b) append, forged",
      peer: LOOPBACK,
      xff: `${FORGED}, ${VISITOR}`,
      cf: FORGED,
      ip: VISITOR,
      via: "forwarded",
    },
    // 3c. nginx `$remote_addr`: overwrites XFF.
    {
      name: "nginx (c) overwrite, honest",
      peer: LOOPBACK,
      xff: VISITOR,
      ip: VISITOR,
      via: "forwarded",
    },
    {
      name: "nginx (c) overwrite, forged",
      peer: LOOPBACK,
      xff: VISITOR,
      cf: FORGED,
      ip: VISITOR,
      via: "forwarded",
    },
    // 4. Cloudflare -> nginx (b): edge appends the visitor (no space), nginx
    // appends the edge.
    {
      name: "Cloudflare -> nginx (b), honest",
      peer: LOOPBACK,
      xff: `${VISITOR}, ${EDGE}`,
      cf: VISITOR,
      ip: VISITOR,
      via: "cf-connecting-ip",
    },
    {
      name: "Cloudflare -> nginx (b), forged",
      peer: LOOPBACK,
      xff: `${FORGED},${VISITOR}, ${EDGE}`,
      cf: VISITOR,
      ip: VISITOR,
      via: "cf-connecting-ip",
    },
    // 4. Cloudflare -> nginx (c): XFF holds only the edge; CF-Connecting-IP is required.
    {
      name: "Cloudflare -> nginx (c), honest",
      peer: LOOPBACK,
      xff: EDGE,
      cf: VISITOR,
      ip: VISITOR,
      via: "cf-connecting-ip",
    },
    {
      name: "Cloudflare -> nginx (c), forged",
      peer: LOOPBACK,
      xff: EDGE,
      cf: VISITOR,
      ip: VISITOR,
      via: "cf-connecting-ip",
    },
    // 4. Cloudflare -> Caddy: the edge is untrusted to Caddy, so XFF = [edge].
    {
      name: "Cloudflare -> Caddy, honest",
      peer: LOOPBACK,
      xff: EDGE,
      cf: VISITOR,
      ip: VISITOR,
      via: "cf-connecting-ip",
    },
    {
      name: "Cloudflare -> Caddy, forged",
      peer: LOOPBACK,
      xff: EDGE,
      cf: VISITOR,
      ip: VISITOR,
      via: "cf-connecting-ip",
    },
    // 4. Cloudflare -> app directly: the peer is the edge.
    {
      name: "Cloudflare direct, honest",
      peer: EDGE,
      xff: VISITOR,
      cf: VISITOR,
      ip: VISITOR,
      via: "cf-connecting-ip",
    },
    {
      name: "Cloudflare direct, forged",
      peer: EDGE,
      xff: `${FORGED},${VISITOR}`,
      cf: VISITOR,
      ip: VISITOR,
      via: "cf-connecting-ip",
    },
    {
      name: "Cloudflare direct over IPv6, honest",
      peer: EDGE_V6,
      xff: VISITOR,
      cf: VISITOR,
      ip: VISITOR,
      via: "cf-connecting-ip",
    },
    // 5. Cloudflare Tunnel: cloudflared adds nothing; the edge appended the
    // visitor to XFF. CF-Connecting-IP is never reached.
    {
      name: "Tunnel on loopback, honest",
      peer: LOOPBACK,
      xff: VISITOR,
      cf: VISITOR,
      ip: VISITOR,
      via: "forwarded",
    },
    {
      name: "Tunnel on loopback, forged",
      peer: LOOPBACK,
      xff: `${FORGED},${VISITOR}`,
      cf: VISITOR,
      ip: VISITOR,
      via: "forwarded",
    },
    {
      name: "Tunnel in Docker, honest",
      peer: CLOUDFLARED,
      xff: VISITOR,
      cf: VISITOR,
      ip: VISITOR,
      via: "forwarded",
    },
    {
      name: "Tunnel in Docker, forged",
      peer: CLOUDFLARED,
      xff: `${FORGED},${VISITOR}`,
      cf: VISITOR,
      ip: VISITOR,
      via: "forwarded",
    },
  ];

  it.each(rows)("$name -> $ip ($via)", ({ peer, xff, cf, ip, via }) => {
    expect(resolve(peer, xff, cf)).toEqual({ ip, via });
  });
});

describe("resolveClientIp", () => {
  it("returns the peer when it is public, ignoring forged headers", () => {
    expect(resolve(ATTACKER, FORGED, FORGED)).toEqual({
      ip: ATTACKER,
      via: "peer",
    });
  });

  it("ignores CF-Connecting-IP from a public peer outside Cloudflare", () => {
    expect(resolve(ATTACKER, undefined, FORGED)).toEqual({
      ip: ATTACKER,
      via: "peer",
    });
  });

  it("ignores CF-Connecting-IP when the walk never reaches a Cloudflare hop", () => {
    expect(resolve(LOOPBACK, VISITOR, FORGED)).toEqual({
      ip: VISITOR,
      via: "forwarded",
    });
  });

  it("sets no IP when the peer is missing or invalid", () => {
    expect(resolve(undefined, VISITOR)).toEqual({ ip: null, via: "none" });
    expect(resolve("", VISITOR)).toEqual({ ip: null, via: "none" });
    expect(resolve("not-an-ip", VISITOR)).toEqual({ ip: null, via: "none" });
  });

  it("returns a private peer with no forwarded headers as the last trusted hop", () => {
    expect(resolve("10.1.2.3")).toEqual({
      ip: "10.1.2.3",
      via: "last-trusted-hop",
    });
  });

  describe("Cloudflare hop without CF-Connecting-IP", () => {
    it("continues the walk into X-Forwarded-For", () => {
      expect(resolve(EDGE, VISITOR)).toEqual({ ip: VISITOR, via: "forwarded" });
    });

    it("continues the walk when CF-Connecting-IP is malformed", () => {
      expect(resolve(EDGE, VISITOR, "garbage")).toEqual({
        ip: VISITOR,
        via: "forwarded",
      });
    });

    it("falls back to the edge address when the chain ends", () => {
      expect(resolve(EDGE)).toEqual({ ip: EDGE, via: "last-trusted-hop" });
    });

    it("falls back to the edge address behind a local proxy", () => {
      expect(resolve(LOOPBACK, EDGE)).toEqual({
        ip: EDGE,
        via: "last-trusted-hop",
      });
    });
  });

  it("splits Cloudflare's comma-without-space X-Forwarded-For", () => {
    expect(resolve(LOOPBACK, `${FORGED},${VISITOR},10.0.0.2`)).toEqual({
      ip: VISITOR,
      via: "forwarded",
    });
  });

  it("joins a repeated X-Forwarded-For header in order", () => {
    expect(resolve(LOOPBACK, [`${FORGED}, ${VISITOR}`, "10.0.0.2"])).toEqual({
      ip: VISITOR,
      via: "forwarded",
    });
  });

  describe("malformed entries", () => {
    it.each([
      "garbage",
      "203.0.113.7:443",
      "[2001:db8::1]",
      "fe80::1%eth0",
      "",
      " ",
      "unknown",
    ])("stops at the last trusted hop on %j", (entry) => {
      expect(resolve(LOOPBACK, `${FORGED}, ${entry}`)).toEqual({
        ip: LOOPBACK,
        via: "last-trusted-hop",
      });
    });

    it("stops at a malformed entry further down the chain", () => {
      expect(resolve(LOOPBACK, `${FORGED}, garbage, 10.0.0.2`)).toEqual({
        ip: "10.0.0.2",
        via: "last-trusted-hop",
      });
    });

    it("stops on a trailing empty entry", () => {
      expect(resolve(LOOPBACK, `${VISITOR}, `)).toEqual({
        ip: LOOPBACK,
        via: "last-trusted-hop",
      });
    });

    it("stops when a repeated CF-Connecting-IP was joined into a list", () => {
      expect(resolve(EDGE, undefined, `${FORGED}, ${VISITOR}`)).toEqual({
        ip: EDGE,
        via: "last-trusted-hop",
      });
    });

    it("ignores a CF-Connecting-IP array", () => {
      expect(resolve(EDGE, undefined, [VISITOR])).toEqual({
        ip: EDGE,
        via: "last-trusted-hop",
      });
    });
  });

  describe("hop limit", () => {
    const privateHops = (n: number) =>
      Array.from({ length: n }, (_, i) => `10.0.0.${i + 1}`);

    it("reaches a client behind 19 trusted entries", () => {
      const xff = [VISITOR, ...privateHops(19)].join(", ");
      expect(resolve(LOOPBACK, xff)).toEqual({ ip: VISITOR, via: "forwarded" });
    });

    it("stops after walking 20 entries", () => {
      const xff = [FORGED, ...privateHops(20)].join(", ");
      expect(resolve(LOOPBACK, xff)).toEqual({
        ip: "10.0.0.1",
        via: "last-trusted-hop",
      });
    });

    it("stops on a very long chain", () => {
      const xff = [FORGED, ...privateHops(200)].join(", ");
      expect(resolve(LOOPBACK, xff).via).toBe("last-trusted-hop");
    });
  });

  describe("address forms", () => {
    it("normalises an IPv4-mapped public peer", () => {
      expect(resolve(`::ffff:${VISITOR}`)).toEqual({
        ip: VISITOR,
        via: "peer",
      });
    });

    it("treats an IPv4-mapped loopback peer as trusted", () => {
      expect(resolve("::ffff:127.0.0.1", VISITOR)).toEqual({
        ip: VISITOR,
        via: "forwarded",
      });
    });

    it("normalises an IPv4-mapped X-Forwarded-For entry", () => {
      expect(resolve(LOOPBACK, `::ffff:${VISITOR}`)).toEqual({
        ip: VISITOR,
        via: "forwarded",
      });
    });

    it("returns a public IPv6 peer", () => {
      expect(resolve("2001:DB8::1", FORGED)).toEqual({
        ip: "2001:db8::1",
        via: "peer",
      });
    });

    it("walks from a private IPv6 peer", () => {
      expect(resolve("fd00::5", "2001:db8::1")).toEqual({
        ip: "2001:db8::1",
        via: "forwarded",
      });
    });

    it("treats a Pseudo IPv4 (240.0.0.0/4) CF-Connecting-IP as the client", () => {
      expect(resolve(EDGE, undefined, "240.16.0.1")).toEqual({
        ip: "240.16.0.1",
        via: "cf-connecting-ip",
      });
    });

    it("treats a Pseudo IPv4 (240.0.0.0/4) X-Forwarded-For entry as the client", () => {
      expect(resolve(LOOPBACK, "240.16.0.1")).toEqual({
        ip: "240.16.0.1",
        via: "forwarded",
      });
    });

    it("does not trust a 100.64.0.0/10 (CGNAT) peer", () => {
      expect(resolve("100.64.0.5", FORGED, FORGED)).toEqual({
        ip: "100.64.0.5",
        via: "peer",
      });
    });
  });
});

// KNOWN LIMITATION. These tests pin behaviour the owner accepted on purpose:
// a Cloudflare source address proves the request came through Cloudflare's
// network, not through this deployment's Cloudflare account. See DEPLOYMENT.md
// § 6 "Client IP and rate limiting" for the risk and how to close it (Cloudflare
// Tunnel, or Authenticated Origin Pulls with your own certificate plus a firewall
// that only admits Cloudflare).
describe("accepted limitation: Cloudflare Worker forgery", () => {
  it("(a) returns an attacker-chosen CF-Connecting-IP from a Cloudflare peer", () => {
    // Another account's Worker fetches the origin directly from a Cloudflare
    // IP and sets CF-Connecting-IP itself. See DEPLOYMENT.md § 6.
    expect(resolve(EDGE, undefined, FORGED)).toEqual({
      ip: FORGED,
      via: "cf-connecting-ip",
    });
  });

  it("(b) returns an attacker-chosen CF-Connecting-IP behind Caddy or Traefik", () => {
    // Caddy/Traefik replace XFF with the Worker's Cloudflare egress address and
    // pass CF-Connecting-IP through. See DEPLOYMENT.md § 6.
    expect(resolve(LOOPBACK, EDGE, FORGED)).toEqual({
      ip: FORGED,
      via: "cf-connecting-ip",
    });
    expect(resolve(TRAEFIK, EDGE, FORGED)).toEqual({
      ip: FORGED,
      via: "cf-connecting-ip",
    });
  });

  it("(c) returns the cross-zone Worker value 2a06:98c0:3600::103 as-is", () => {
    // Cloudflare-to-Cloudflare subrequests across zones carry this fixed
    // address, so all such users share one rate-limit bucket. See DEPLOYMENT.md § 6.
    expect(resolve(EDGE, undefined, "2a06:98c0:3600::103")).toEqual({
      ip: "2a06:98c0:3600::103",
      via: "cf-connecting-ip",
    });
  });
});

describe("documented risk: clients on a trusted private network", () => {
  it("believes X-Forwarded-For from a LAN client talking to the app directly", () => {
    // Every private address is a trusted hop, so anyone on the same LAN, VPC or
    // shared container network can choose their IP. See DEPLOYMENT.md § 6.
    expect(resolve("192.168.1.50", FORGED)).toEqual({
      ip: FORGED,
      via: "forwarded",
    });
  });
});
