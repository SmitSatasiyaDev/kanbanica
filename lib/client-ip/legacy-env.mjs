// @ts-check

/**
 * The client IP is now found automatically (see server.mjs), so the two
 * manual proxy settings are gone. A deployment that still sets them must keep
 * booting: warn once and ignore them.
 *
 * Plain ESM with JSDoc types: `server.mjs` imports this directly at runtime,
 * so it may only import `node:*` builtins and sibling `.mjs` files. Both
 * server.mjs and lib/env.ts call it; the flag on `globalThis` keeps it to one
 * warning per process, even when a bundler duplicates this module.
 */

export const LEGACY_CLIENT_IP_ENV_VARS = Object.freeze([
  "CLIENT_IP_HEADER",
  "TRUSTED_PROXY_IPS",
]);

const state = /** @type {{ __kanbanicaLegacyClientIpEnvWarned?: boolean }} */ (
  globalThis
);

/**
 * @param {Record<string, string | undefined>} env
 * @param {{ warn(message: string): void }} [log]
 */
export function warnLegacyClientIpEnv(env, log = console) {
  if (state.__kanbanicaLegacyClientIpEnvWarned) {
    return;
  }
  const set = LEGACY_CLIENT_IP_ENV_VARS.filter(
    (key) => (env[key] ?? "").trim() !== ""
  );
  if (set.length === 0) {
    return;
  }
  state.__kanbanicaLegacyClientIpEnvWarned = true;
  log.warn(
    `[env] ${set.join(", ")}: no longer used, ignored. The client IP is now detected automatically; remove ${set.length === 1 ? "this variable" : "these variables"}. See DEPLOYMENT.md § 6.`
  );
}
