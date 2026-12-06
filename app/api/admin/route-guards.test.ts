import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const adminApiDir = dirname(fileURLToPath(import.meta.url));

describe("app/api/admin route guards", () => {
  it("every exported admin handler calls getAdminSession", () => {
    const routes = (
      readdirSync(adminApiDir, { recursive: true }) as string[]
    ).filter((f) => f.endsWith("route.ts"));
    expect(routes.length).toBeGreaterThan(0);

    for (const file of routes) {
      const src = readFileSync(join(adminApiDir, file), "utf8");
      const handlers = src.match(
        /export async function (?:GET|POST|PUT|PATCH|DELETE)\b/gu
      );
      expect(
        handlers?.length ?? 0,
        `${file} has no exported handler`
      ).toBeGreaterThanOrEqual(1);
      const guards = src.match(/getAdminSession\(\)/gu);
      expect(
        guards?.length ?? 0,
        `${file}: ${handlers?.length} handlers but ${guards?.length ?? 0} getAdminSession() calls`
      ).toBeGreaterThanOrEqual(handlers?.length ?? 0);
    }
  });
});
