import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const adminApiDir = dirname(fileURLToPath(import.meta.url));

const METHODS = "GET|POST|PUT|PATCH|DELETE";
// `export async function GET`, `export function GET` and `export const GET =`.
const HANDLER = new RegExp(
  `^export\\s+(?:async\\s+function|function|const)\\s+(?:${METHODS})\\b`,
  "u"
);
// A re-export (`export { GET } from ...`) hides the handler body from this
// test, so it is refused instead of silently skipped.
const REEXPORT = new RegExp(`^export\\s*\\{[^}]*\\b(?:${METHODS})\\b`, "mu");

/** Splits a route file into its top-level `export ...` chunks. */
function exportChunks(src: string): string[] {
  const starts = [...src.matchAll(/^export\s/gmu)].map((m) => m.index ?? 0);
  return starts.map((start, i) =>
    src.slice(start, starts[i + 1] ?? src.length)
  );
}

describe("app/api/admin route guards", () => {
  it("every exported admin handler awaits getAdminSession() first", () => {
    const routes = (
      readdirSync(adminApiDir, { recursive: true }) as string[]
    ).filter((f) => f.endsWith("route.ts"));
    expect(routes.length).toBeGreaterThan(0);

    for (const file of routes) {
      const src = readFileSync(join(adminApiDir, file), "utf8");
      expect(REEXPORT.test(src), `${file} re-exports a handler`).toBe(false);

      const handlers = exportChunks(src).filter((chunk) => HANDLER.test(chunk));
      expect(
        handlers.length,
        `${file} has no exported handler`
      ).toBeGreaterThan(0);

      for (const chunk of handlers) {
        const [name] = chunk.split("\n");
        const firstAwait = chunk.indexOf("await ");
        expect(firstAwait, `${file}: ${name} never awaits`).toBeGreaterThan(-1);
        expect(
          chunk.slice(firstAwait).startsWith("await getAdminSession()"),
          `${file}: ${name} must make getAdminSession() its first await`
        ).toBe(true);
      }
    }
  });

  it("the check catches an arrow-function handler and a late guard", () => {
    const arrow =
      "export const GET = async () => {\n  const x = await load();\n  await getAdminSession();\n};\n";
    const guarded =
      "export const GET = async () => {\n  const s = await getAdminSession();\n};\n";
    const [arrowChunk] = exportChunks(arrow);
    const [guardedChunk] = exportChunks(guarded);
    expect(HANDLER.test(arrowChunk)).toBe(true);
    expect(
      arrowChunk
        .slice(arrowChunk.indexOf("await "))
        .startsWith("await getAdminSession()")
    ).toBe(false);
    expect(
      guardedChunk
        .slice(guardedChunk.indexOf("await "))
        .startsWith("await getAdminSession()")
    ).toBe(true);
  });
});
