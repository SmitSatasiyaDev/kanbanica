import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const usersApiDir = dirname(fileURLToPath(import.meta.url));

// Orbit's server actions (ban, role, delete) and server reads replaced the
// legacy list, detail, ban, unban and delete routes. Impersonation is the one
// route left, because it has to set cookies.
describe("app/api/admin/users", () => {
  it("holds only [id]/impersonate", () => {
    const files = (readdirSync(usersApiDir, { recursive: true }) as string[])
      .map((f) => f.split("\\").join("/"))
      .filter((f) => !f.endsWith("legacy-routes-removed.test.ts"))
      .sort();

    expect(files).toEqual([
      "[id]",
      "[id]/impersonate",
      "[id]/impersonate/route.test.ts",
      "[id]/impersonate/route.ts",
    ]);
  });

  it("the four legacy route files are gone", () => {
    for (const file of [
      "route.ts",
      "[id]/route.ts",
      "[id]/ban/route.ts",
      "[id]/unban/route.ts",
    ]) {
      expect(existsSync(join(usersApiDir, file)), file).toBe(false);
    }
  });
});
