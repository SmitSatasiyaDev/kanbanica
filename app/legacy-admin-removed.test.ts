import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SCANNED = ["app", "components", "lib", "hooks"];
// A quoted string that starts with the legacy /admin UI path. `/api/admin`
// does not match: the quote must be directly followed by `/admin`.
const LEGACY_ADMIN_LINK = /["'`]\/admin(?:\/|["'`?])/u;
// Files that name `/admin` on purpose. `lib/return-path.ts` lists `/admin` and
// `/admin/login` as paths a return target may never point at (the old URLs
// redirect to Orbit, so a stale `next=/admin/...` must be refused, not followed).
// That is a block list, not a link to the removed pages.
// `lib/auth-disabled-paths.ts` lists Better Auth's `/admin/*` API routes
// (`/admin/stop-impersonating`, `/admin/list-users`, ...) that the admin plugin
// mounts under `/api/auth` and that are switched off. Those are API paths in a
// block list, not links to the removed `/admin` UI pages.
const EXEMPT_FILES = new Set([
  "lib/return-path.ts",
  "lib/auth-disabled-paths.ts",
]);
const TEST_FILE = /\.test\.tsx?$/u;
const SOURCE_FILE = /\.(?:ts|tsx)$/u;

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next") {
      continue;
    }
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...sourceFiles(full));
    } else if (SOURCE_FILE.test(entry) && !TEST_FILE.test(entry)) {
      found.push(full);
    }
  }
  return found;
}

describe("legacy /admin UI", () => {
  it("app/admin and components/admin are gone", () => {
    expect(existsSync(join(ROOT, "app/admin"))).toBe(false);
    expect(existsSync(join(ROOT, "components/admin"))).toBe(false);
  });

  it("no source links to a legacy /admin page", () => {
    const offenders: string[] = [];
    for (const top of SCANNED) {
      for (const file of sourceFiles(join(ROOT, top))) {
        const relative = file.replace(`${ROOT}/`, "");
        if (EXEMPT_FILES.has(relative)) {
          continue;
        }
        if (LEGACY_ADMIN_LINK.test(readFileSync(file, "utf8"))) {
          offenders.push(relative);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("the link pattern ignores /api/admin and catches /admin", () => {
    expect(LEGACY_ADMIN_LINK.test('fetch("/api/admin/users")')).toBe(false);
    expect(LEGACY_ADMIN_LINK.test('href="/admin/users"')).toBe(true);
    expect(LEGACY_ADMIN_LINK.test("push('/admin')")).toBe(true);
    expect(LEGACY_ADMIN_LINK.test("`/admin?x=1`")).toBe(true);
  });
});
