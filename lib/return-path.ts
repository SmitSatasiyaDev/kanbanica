// Return path ("next") rules. Pure and client-safe: no imports.
//
// `/post-auth` is the only place that follows `next`. Every reader goes through
// parseSafePath / safeReturnPath, never a raw query value.

export const RETURN_PATH_MAX_LENGTH = 2048;

const PLACEHOLDER_ORIGIN = "http://return.invalid";

// Auth and API targets are never a return path (matched on a segment boundary).
const BLOCKED_PREFIXES = [
  "/api",
  "/_next",
  "/login",
  "/signup",
  "/post-auth",
  "/forgot-password",
  "/reset-password",
  "/complete-profile",
  "/setup",
  "/admin/login",
];

const ADMIN_ONLY_PREFIXES = ["/orbit", "/admin"];

function hasControlCharacter(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function pathnameOf(path: string): string {
  const end = path.search(/[?#]/u);
  return end === -1 ? path : path.slice(0, end);
}

function matchesPrefix(path: string, prefix: string): boolean {
  const pathname = pathnameOf(path);
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Checks shape only: a same-origin, path-only value. Returns the normalized
 * `pathname + search + hash`, or null for anything that could leave the origin.
 */
export function parseSafePath(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  if (raw.length < 1 || raw.length > RETURN_PATH_MAX_LENGTH) {
    return null;
  }
  if (raw[0] !== "/" || raw[1] === "/" || raw[1] === "\\") {
    return null;
  }
  if (raw.includes("\\") || hasControlCharacter(raw)) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw, PLACEHOLDER_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== PLACEHOLDER_ORIGIN) {
    return null;
  }
  const out = url.pathname + url.search + url.hash;
  // Validate the OUTPUT too. URL parsing collapses dot segments (including
  // %2e), so "/..//evil.com" comes out as "//evil.com", a scheme-relative URL
  // that the shape checks on the raw input cannot see. Encoding can also make
  // the output longer than the input.
  if (
    out.length > RETURN_PATH_MAX_LENGTH ||
    out[0] !== "/" ||
    out[1] === "/" ||
    out[1] === "\\"
  ) {
    return null;
  }
  return out;
}

/** `parseSafePath`, minus the auth and API targets that must never be a return path. */
export function safeReturnPath(raw: unknown): string | null {
  const path = parseSafePath(raw);
  if (path === null) {
    return null;
  }
  // A bare `?` or `#` directly after the prefix still counts as a boundary.
  if (BLOCKED_PREFIXES.some((prefix) => matchesPrefix(path, prefix))) {
    return null;
  }
  return path;
}

/** True for `/orbit` and `/admin` and anything below them. */
export function isAdminOnlyPath(path: string): boolean {
  return ADMIN_ONLY_PREFIXES.some((prefix) => matchesPrefix(path, prefix));
}

export function postAuthUrl(next: string | null): string {
  return next ? `/post-auth?next=${encodeURIComponent(next)}` : "/post-auth";
}

export function loginUrl(next: string | null): string {
  return next ? `/login?next=${encodeURIComponent(next)}` : "/login";
}

/** A repeated query parameter (`?next=a&next=b`) is treated as absent. */
export function singleParam(
  v: string | string[] | undefined
): string | undefined {
  return Array.isArray(v) ? undefined : v;
}
