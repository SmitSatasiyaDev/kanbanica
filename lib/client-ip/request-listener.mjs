// @ts-check
import { randomBytes } from "node:crypto";
import { normalizeIp } from "./ranges.mjs";

/**
 * The HTTP request listener `server.mjs` puts in front of Next.js. It works
 * out each request's client IP from the TCP peer and the forwarded headers,
 * and hands it to the app on an internal header that only this process can
 * set. Better Auth reads that header and nothing else.
 *
 * Plain ESM with JSDoc types: `server.mjs` imports this directly at runtime,
 * so it may only import `node:*` builtins and sibling `.mjs` files.
 */

/** @typedef {import("node:http").IncomingMessage} IncomingMessage */
/** @typedef {import("node:http").ServerResponse} ServerResponse */

/**
 * @typedef {(input: {
 *   peer: string | null | undefined,
 *   xForwardedFor?: string | string[],
 *   cfConnectingIp?: string | string[],
 * }) => { ip: string | null }} ResolveFn
 */

export const CLIENT_IP_HEADER_PREFIX = "x-kanbanica-client-ip-";

/**
 * A fresh, unguessable internal header name: the prefix plus 32 lowercase hex
 * characters. Lowercase because Node lowercases incoming header names.
 *
 * @returns {string}
 */
export function createClientIpHeaderName() {
  return CLIENT_IP_HEADER_PREFIX + randomBytes(16).toString("hex");
}

/**
 * Wraps the Next.js request handler. A request whose socket has no valid peer
 * address never reaches the app: it gets a 400, or its socket is destroyed
 * when it can no longer be answered. For every other request it deletes any
 * client-sent copy of the internal header, then sets the header to the
 * resolved client IP. When no IP resolves the header stays absent. It then
 * appends the socket peer to X-Forwarded-For (see the comment in the body).
 *
 * If the resolver throws or the handler rejects, the error is logged and the
 * client gets a plain 500 (when nothing has been sent yet).
 *
 * @param {{
 *   handle: (req: IncomingMessage, res: ServerResponse) => unknown,
 *   headerName: string,
 *   resolve: ResolveFn,
 *   log?: { error(...args: unknown[]): void },
 * }} options
 * @returns {(req: IncomingMessage, res: ServerResponse) => void}
 */
export function createClientIpListener({
  handle,
  headerName,
  resolve,
  log = console,
}) {
  /**
   * @param {IncomingMessage} req
   * @param {ServerResponse} res
   */
  async function serve(req, res) {
    // Fail closed without a usable peer. A client that sends a request and
    // resets the connection at once can leave `remoteAddress` undefined; such
    // a request would reach the app with no internal header and no peer in
    // X-Forwarded-For. Nothing is logged: a client can cause this at will.
    // Node reports a link-local peer with its zone id (`fe80::1%eth0`). The
    // zone is stripped here, from the socket peer only: normalizeIp stays
    // strict, so a zone id inside X-Forwarded-For is still malformed.
    const raw = req.socket.remoteAddress?.replace(/%.*$/u, "");
    const peer = normalizeIp(raw);
    if (peer === null) {
      if (req.socket.writable && !res.headersSent) {
        res.statusCode = 400;
        res.setHeader("connection", "close");
        res.end();
      } else {
        req.socket.destroy();
      }
      return;
    }

    delete req.headers[headerName];
    const { ip } = resolve({
      peer: raw,
      xForwardedFor: req.headers["x-forwarded-for"],
      cfConnectingIp: req.headers["cf-connecting-ip"],
    });
    if (ip) {
      req.headers[headerName] = ip;
    }
    // Append the peer to X-Forwarded-For, as a proxy does. Next.js re-sends
    // some Server Action requests to itself (http://localhost:PORT) with a
    // copy of these headers; that copy comes back from a trusted loopback
    // peer, and without the real peer in the chain a client's forged
    // X-Forwarded-For would be believed. With it, the walk replays to the same
    // client. It also makes Next's own `x-forwarded-for ??= peer` a no-op.
    const existing = req.headers["x-forwarded-for"];
    req.headers["x-forwarded-for"] =
      existing === undefined
        ? peer
        : `${Array.isArray(existing) ? existing.join(", ") : existing}, ${peer}`;
    await handle(req, res);
  }

  return (req, res) => {
    serve(req, res).catch((error) => {
      log.error("[server] Failed to handle request", req.url, error);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end("Internal Server Error");
      }
    });
  };
}
