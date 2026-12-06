// SWAP(task-1): stand-in for `@/lib/return-path` (Task 1 owns the real module).
// Same published signatures. After Task 1 merges, delete this file and import
// from "@/lib/return-path" in `app/(auth)/_components/auth-form.tsx` and
// `app/(auth)/login/page.tsx`.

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

function parseSafePath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length < 1 || raw.length > 2048) {
    return null;
  }
  if (raw[0] !== "/" || raw[1] === "/" || raw[1] === "\\") {
    return null;
  }
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\\" || code < 0x20 || code === 0x7f) {
      return null;
    }
  }
  try {
    const url = new URL(raw, "http://return.invalid");
    if (url.origin !== "http://return.invalid") {
      return null;
    }
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

export function safeReturnPath(raw: unknown): string | null {
  const path = parseSafePath(raw);
  if (!path) {
    return null;
  }
  const blocked = BLOCKED_PREFIXES.some(
    (p) =>
      path === p ||
      path.startsWith(`${p}/`) ||
      path.startsWith(`${p}?`) ||
      path.startsWith(`${p}#`)
  );
  return blocked ? null : path;
}

export function postAuthUrl(next: string | null | undefined): string {
  return next ? `/post-auth?next=${encodeURIComponent(next)}` : "/post-auth";
}

export function singleParam(
  value: string | string[] | undefined
): string | undefined {
  return Array.isArray(value) ? undefined : value;
}
