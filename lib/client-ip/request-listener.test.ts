import { once } from "node:events";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCloudflareRangeStore } from "./cloudflare-ranges.mjs";
import { createTrustedRanges } from "./ranges.mjs";
import {
  CLIENT_IP_HEADER_PREFIX,
  createClientIpHeaderName,
  createClientIpListener,
} from "./request-listener.mjs";
import { resolveClientIp } from "./resolve.mjs";

const HEADER = "x-kanbanica-client-ip-0123456789abcdef0123456789abcdef";
const ranges = createTrustedRanges(createCloudflareRangeStore());

type ResolveInput = {
  peer: string | null | undefined;
  xForwardedFor?: string | string[];
  cfConnectingIp?: string | string[];
};

const realResolve = (input: ResolveInput) =>
  resolveClientIp({ ...input, ranges });

/** A minimal stand-in for an IncomingMessage: only what the listener reads. */
function fakeRequest(
  remoteAddress: string | undefined,
  headers: Record<string, string | string[]>,
  { writable = true } = {}
) {
  return {
    socket: { remoteAddress, writable, destroy: vi.fn() },
    headers: { ...headers },
  } as unknown as IncomingMessage & {
    socket: { destroy: ReturnType<typeof vi.fn> };
  };
}

function fakeResponse() {
  return {
    headersSent: false,
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as string | undefined,
    ended: false,
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
    },
    end(body?: string) {
      this.body = body;
      this.ended = true;
    },
  };
}

/** Calls the listener and waits for the handler (or the 500 path) to finish. */
async function run(
  listener: (req: IncomingMessage, res: ServerResponse) => void,
  req: IncomingMessage,
  res = fakeResponse()
) {
  listener(req, res as unknown as ServerResponse);
  await new Promise((r) => setImmediate(r));
  return res;
}

describe("createClientIpHeaderName", () => {
  it("is the fixed prefix plus 32 lowercase hex characters", () => {
    const name = createClientIpHeaderName();
    expect(CLIENT_IP_HEADER_PREFIX).toBe("x-kanbanica-client-ip-");
    expect(name).toMatch(/^x-kanbanica-client-ip-[0-9a-f]{32}$/u);
  });

  it("is different every time", () => {
    const names = new Set(
      Array.from({ length: 50 }, () => createClientIpHeaderName())
    );
    expect(names.size).toBe(50);
  });
});

describe("createClientIpListener", () => {
  it("sets the resolved IP on the internal header before calling the handler", async () => {
    const seen: Record<string, unknown>[] = [];
    const listener = createClientIpListener({
      headerName: HEADER,
      resolve: realResolve,
      handle: async (req: IncomingMessage) => {
        seen.push({ ...req.headers });
      },
    });
    await run(listener, fakeRequest("203.0.113.7", {}));
    expect(seen).toHaveLength(1);
    expect(seen[0][HEADER]).toBe("203.0.113.7");
  });

  it("strips a forged copy of the internal header and replaces it with the resolved IP", async () => {
    let value: unknown;
    const listener = createClientIpListener({
      headerName: HEADER,
      resolve: realResolve,
      handle: async (req: IncomingMessage) => {
        value = req.headers[HEADER];
      },
    });
    await run(
      listener,
      fakeRequest("198.51.100.9", {
        [HEADER]: "6.6.6.6",
        "x-forwarded-for": "6.6.6.6",
        "cf-connecting-ip": "6.6.6.6",
      })
    );
    expect(value).toBe("198.51.100.9");
  });

  // A client that sends a request and resets the connection at once can leave
  // the socket without a remote address. Such a request never reaches the app:
  // it would carry no internal header and no peer in X-Forwarded-For.
  it.each([
    ["missing", undefined],
    ["invalid", "not-an-ip"],
  ])(
    "refuses a request whose peer is %s with 400, without calling the handler",
    async (_label, peer) => {
      const handle = vi.fn(async () => {});
      const log = { error: vi.fn() };
      const listener = createClientIpListener({
        headerName: HEADER,
        resolve: realResolve,
        handle,
        log,
      });
      const req = fakeRequest(peer, {
        [HEADER]: "6.6.6.6",
        "x-forwarded-for": "6.6.6.6",
      });
      const res = await run(listener, req);
      expect(handle).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(400);
      expect(res.ended).toBe(true);
      expect(res.headers.connection).toBe("close");
      expect(req.socket.destroy).not.toHaveBeenCalled();
      expect(log.error).not.toHaveBeenCalled();
    }
  );

  it("destroys the socket of a peerless request when it can no longer answer", async () => {
    const handle = vi.fn(async () => {});
    const log = { error: vi.fn() };
    const listener = createClientIpListener({
      headerName: HEADER,
      resolve: realResolve,
      handle,
      log,
    });
    const req = fakeRequest(undefined, {}, { writable: false });
    const res = await run(listener, req);
    expect(handle).not.toHaveBeenCalled();
    expect(res.ended).toBe(false);
    expect(req.socket.destroy).toHaveBeenCalledTimes(1);
    expect(log.error).not.toHaveBeenCalled();
  });

  it("passes the socket peer, X-Forwarded-For and CF-Connecting-IP to the resolver", async () => {
    const resolve = vi.fn((_input: ResolveInput) => ({ ip: "192.0.2.1" }));
    const listener = createClientIpListener({
      headerName: HEADER,
      resolve,
      handle: async () => {},
    });
    await run(
      listener,
      fakeRequest("127.0.0.1", {
        "x-forwarded-for": "203.0.113.7, 10.0.0.2",
        "cf-connecting-ip": "203.0.113.8",
        "x-real-ip": "6.6.6.6",
      })
    );
    expect(resolve).toHaveBeenCalledWith({
      peer: "127.0.0.1",
      xForwardedFor: "203.0.113.7, 10.0.0.2",
      cfConnectingIp: "203.0.113.8",
    });
  });

  it("trusts X-Forwarded-For only through a trusted peer", async () => {
    const values: unknown[] = [];
    const listener = createClientIpListener({
      headerName: HEADER,
      resolve: realResolve,
      handle: async (req: IncomingMessage) => {
        values.push(req.headers[HEADER]);
      },
    });
    const xff = { "x-forwarded-for": "203.0.113.9" };
    await run(listener, fakeRequest("::ffff:127.0.0.1", xff));
    await run(listener, fakeRequest("198.51.100.9", xff));
    expect(values).toEqual(["203.0.113.9", "198.51.100.9"]);
  });

  it("answers 500 and logs when the handler rejects before sending headers", async () => {
    const log = { error: vi.fn() };
    const listener = createClientIpListener({
      headerName: HEADER,
      resolve: realResolve,
      handle: async () => {
        throw new Error("boom");
      },
      log,
    });
    const res = await run(listener, fakeRequest("203.0.113.7", {}));
    expect(res.statusCode).toBe(500);
    expect(res.body).toBe("Internal Server Error");
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it("only logs when the handler rejects after headers were sent", async () => {
    const log = { error: vi.fn() };
    const listener = createClientIpListener({
      headerName: HEADER,
      resolve: realResolve,
      handle: async () => {
        throw new Error("late");
      },
      log,
    });
    const res = fakeResponse();
    res.headersSent = true;
    res.statusCode = 200;
    const end = vi.spyOn(res, "end");
    await run(listener, fakeRequest("203.0.113.7", {}), res);
    expect(res.statusCode).toBe(200);
    expect(end).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it("answers 500 when the resolver throws, without calling the handler", async () => {
    const log = { error: vi.fn() };
    const handle = vi.fn(async () => {});
    const listener = createClientIpListener({
      headerName: HEADER,
      resolve: () => {
        throw new Error("bad");
      },
      handle,
      log,
    });
    const res = await run(listener, fakeRequest("203.0.113.7", {}));
    expect(res.statusCode).toBe(500);
    expect(handle).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});

describe("createClientIpListener: forwarding the peer for self-requests", () => {
  /** Runs one request through the listener; returns the headers the app saw. */
  async function pass(
    peer: string | undefined,
    headers: Record<string, string | string[]>
  ) {
    let seen: Record<string, string | string[] | undefined> = {};
    const listener = createClientIpListener({
      headerName: HEADER,
      resolve: realResolve,
      handle: async (req: IncomingMessage) => {
        seen = { ...req.headers };
      },
    });
    await run(listener, fakeRequest(peer, headers));
    return seen;
  }

  /**
   * Next.js re-sends some Server Action requests to itself
   * (http://localhost:PORT) with a copy of the request headers. That copy
   * arrives from a loopback peer and must resolve to the same client.
   */
  async function firstAndReentry(
    peer: string,
    headers: Record<string, string>
  ) {
    const first = await pass(peer, headers);
    const copy = Object.fromEntries(
      Object.entries(first).filter(([, v]) => v !== undefined)
    ) as Record<string, string | string[]>;
    const reentry = await pass("::1", copy);
    return [first[HEADER], reentry[HEADER]];
  }

  it("a direct public peer forging X-Forwarded-For keeps its own IP on re-entry", async () => {
    const [first, reentry] = await firstAndReentry("198.51.100.7", {
      "x-forwarded-for": "6.6.6.6",
      "cf-connecting-ip": "6.6.6.6",
    });
    expect(first).toBe("198.51.100.7");
    expect(reentry).toBe("198.51.100.7");
  });

  it("a client behind a proxy keeps its IP on re-entry", async () => {
    // Caddy on the same host appended the visitor after a forged entry.
    const [first, reentry] = await firstAndReentry("127.0.0.1", {
      "x-forwarded-for": "6.6.6.6, 203.0.113.7",
    });
    expect(first).toBe("203.0.113.7");
    expect(reentry).toBe("203.0.113.7");
  });

  it("a client behind a proxy chain on a Docker network keeps its IP on re-entry", async () => {
    const [first, reentry] = await firstAndReentry("172.18.0.5", {
      "x-forwarded-for": "6.6.6.6, 203.0.113.7, 10.0.0.2",
    });
    expect(first).toBe("203.0.113.7");
    expect(reentry).toBe("203.0.113.7");
  });

  it("a visitor through Cloudflare keeps its IP on re-entry", async () => {
    // Cloudflare edge connects directly; the edge set CF-Connecting-IP.
    const [first, reentry] = await firstAndReentry("172.70.1.2", {
      "x-forwarded-for": "203.0.113.7",
      "cf-connecting-ip": "203.0.113.7",
    });
    expect(first).toBe("203.0.113.7");
    expect(reentry).toBe("203.0.113.7");
  });

  it("a visitor through Cloudflare and a proxy keeps its IP on re-entry", async () => {
    const [first, reentry] = await firstAndReentry("127.0.0.1", {
      "x-forwarded-for": "203.0.113.7, 172.70.1.2",
      "cf-connecting-ip": "203.0.113.7",
    });
    expect(first).toBe("203.0.113.7");
    expect(reentry).toBe("203.0.113.7");
  });

  it("appends the normalised peer to an existing X-Forwarded-For", async () => {
    const seen = await pass("::ffff:198.51.100.7", {
      "x-forwarded-for": "6.6.6.6, 10.0.0.2",
    });
    expect(seen["x-forwarded-for"]).toBe("6.6.6.6, 10.0.0.2, 198.51.100.7");
  });

  it("sets X-Forwarded-For to the peer when the request had none", async () => {
    const seen = await pass("2001:DB8::1", {});
    expect(seen["x-forwarded-for"]).toBe("2001:db8::1");
  });

  // Node reports a link-local peer on a dual-stack listener with its zone id.
  it("accepts a link-local peer with a zone id and forwards it without the zone", async () => {
    const seen = await pass("fe80::1%eth0", {});
    expect(seen[HEADER]).toBe("fe80::1");
    expect(String(seen["x-forwarded-for"]).endsWith("fe80::1")).toBe(true);
    expect(String(seen["x-forwarded-for"])).not.toContain("%");
  });

  it("still treats an X-Forwarded-For entry with a zone id as malformed", async () => {
    // The walk stops at the malformed entry and keeps the trusted peer.
    const seen = await pass("127.0.0.1", {
      "x-forwarded-for": "6.6.6.6, fe80::2%eth0",
    });
    expect(seen[HEADER]).toBe("127.0.0.1");
  });
});

describe("createClientIpListener on a real HTTP server", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      server.close();
      await once(server, "close");
      server = undefined;
    }
  });

  it("drops every client-sent spelling of the internal header", async () => {
    const seen: Record<string, unknown>[] = [];
    server = createServer(
      createClientIpListener({
        headerName: HEADER,
        // Treat the loopback test client as an unresolved peer, so the only
        // way a value could reach the handler is the forged one.
        resolve: () => ({ ip: null }),
        handle: async (req: IncomingMessage, res: ServerResponse) => {
          seen.push({ ...req.headers });
          res.end("ok");
        },
      })
    );
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(
        { host: "127.0.0.1", port, path: "/", method: "GET" },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode));
        }
      );
      req.on("error", reject);
      // Two copies with different casing: Node merges them into one entry.
      req.setHeader(HEADER.toUpperCase(), ["6.6.6.6", "7.7.7.7"]);
      req.end();
    });

    expect(status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(HEADER in seen[0]).toBe(false);
  });

  it("sets the loopback peer when the real resolver runs", async () => {
    let value: unknown;
    server = createServer(
      createClientIpListener({
        headerName: HEADER,
        resolve: realResolve,
        handle: async (req: IncomingMessage, res: ServerResponse) => {
          value = req.headers[HEADER];
          res.end("ok");
        },
      })
    );
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    await new Promise<void>((resolve, reject) => {
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port,
          path: "/",
          headers: { [HEADER]: "6.6.6.6", "x-forwarded-for": "203.0.113.9" },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve());
        }
      );
      req.on("error", reject);
      req.end();
    });

    // The loopback peer is a trusted hop, so its X-Forwarded-For is believed;
    // the forged internal header never is.
    expect(value).toBe("203.0.113.9");
  });
});
