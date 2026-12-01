import { z } from "zod";

/**
 * Client-IP configuration for Better Auth's rate limiter and session tracking.
 *
 * Better Auth resolves the client IP from request headers (`advanced.ipAddress`
 * in its options). Out of the box it reads `X-Forwarded-For` and accepts the
 * header only when it holds exactly one address. Which header a deployment can
 * trust depends on the proxy in front of the app, so two optional env vars map
 * onto the two options that matter:
 *
 * - `CLIENT_IP_HEADER` -> `ipAddressHeaders: [header]`. Read the IP from this
 *   one header only, e.g. `x-real-ip`. Use it when your proxy overwrites that
 *   header with the real client address on every request.
 * - `TRUSTED_PROXY_IPS` -> `trustedProxies`. Comma-separated proxy IPs or CIDR
 *   ranges. The forwarded chain is walked right to left, trusted hops are
 *   skipped, and the first untrusted address is the client.
 *
 * Both unset keeps Better Auth's default. This module is pure (no env, no I/O)
 * so it can be unit tested; `lib/env.ts` wires the schemas to `process.env`.
 */

export interface IpAddressConfig {
  ipAddressHeaders?: string[];
  trustedProxies?: string[];
}

const ipv4 = z.ipv4();
const ipv6 = z.ipv6();
const DIGITS_ONLY = /^\d+$/;
// RFC 9110 token characters are wider, but real header names are letters,
// digits and dashes. Rejecting the rest also rules out whitespace and commas
// from a mistyped value such as "x-real-ip, x-forwarded-for".
const HEADER_NAME = /^[A-Za-z0-9-]+$/;

/** True for a plain IPv4/IPv6 address or an `address/prefix` CIDR range. */
export function isIpOrCidr(value: string): boolean {
  const slash = value.indexOf("/");
  const address = slash === -1 ? value : value.slice(0, slash);
  const isV4 = ipv4.safeParse(address).success;
  const isV6 = !isV4 && ipv6.safeParse(address).success;
  if (!(isV4 || isV6)) {
    return false;
  }
  if (slash === -1) {
    return true;
  }
  const prefix = value.slice(slash + 1);
  if (!DIGITS_ONLY.test(prefix)) {
    return false;
  }
  return Number(prefix) <= (isV4 ? 32 : 128);
}

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

/**
 * `TRUSTED_PROXY_IPS`: comma-separated IPs or CIDR ranges. An invalid entry is a
 * startup error: Better Auth would only log a warning and silently drop it,
 * leaving the operator believing a proxy is trusted when it is not.
 */
export const trustedProxyIpsSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .transform((value) =>
      value
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)
    )
    .pipe(
      z.array(z.string()).superRefine((entries, ctx) => {
        for (const entry of entries) {
          if (!isIpOrCidr(entry)) {
            ctx.addIssue({
              code: "custom",
              message: `TRUSTED_PROXY_IPS entry "${entry}" is not an IP address or CIDR range`,
            });
          }
        }
      })
    )
    .optional()
);

/** `CLIENT_IP_HEADER`: one header name, normalised to lowercase. */
export const clientIpHeaderSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .regex(
      HEADER_NAME,
      "CLIENT_IP_HEADER must be a single header name such as x-real-ip"
    )
    .transform((value) => value.toLowerCase())
    .optional()
);

/**
 * Builds Better Auth's `advanced.ipAddress` value, or `undefined` when neither
 * option is set so the library default stays in force.
 */
export function buildIpAddressConfig(options: {
  clientIpHeader?: string | undefined;
  trustedProxyIps?: string[] | undefined;
}): IpAddressConfig | undefined {
  const config: IpAddressConfig = {};
  if (options.clientIpHeader) {
    config.ipAddressHeaders = [options.clientIpHeader];
  }
  if (options.trustedProxyIps && options.trustedProxyIps.length > 0) {
    config.trustedProxies = options.trustedProxyIps;
  }
  return Object.keys(config).length > 0 ? config : undefined;
}
