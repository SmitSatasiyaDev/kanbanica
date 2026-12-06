import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SCANNED = ["app", "components", "lib", "hooks"];
// A quoted string that starts with the legacy /admin UI path. `/api/admin`
// does not match: the quote must be directly followed by `/admin`.
const LEGACY_ADMIN_LINK = /["'`]\/admin(?:\/|["'`?])/u;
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
        const source = readFileSync(file, "utf8");
        if (LEGACY_ADMIN_LINK.test(source)) {
          offenders.push(file.replace(`${ROOT}/`, ""));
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
