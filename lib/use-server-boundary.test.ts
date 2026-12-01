import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Every export of a "use server" module is a callable server action. Internal
// helpers that take userId / workspaceId from their caller must not live in
// such a module.

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

// The directive on its own line, either quote style, semicolon optional.
const USE_SERVER = /^\s*["']use server["'];?\s*$/m;

// An export statement naming `name` in any form: `export async function`,
// `export function`, `export const/let/var`, `export { … }` (also multi-line
// and `as` aliases) and `export { … } from` / `export * from` re-exports.
const exportsName = (source: string, name: string) => {
  const n = `\\b${name}\\b`;
  const declared = new RegExp(
    `^\\s*export\\s+(?:default\\s+)?(?:async\\s+)?(?:function\\*?|const|let|var|class)\\s+${n}`,
    "m"
  );
  const listed = new RegExp(`^\\s*export\\s*(?:type\\s*)?\\{[^}]*${n}`, "m");
  const starFromHelperModule =
    /^\s*export\s*\*\s*(?:as\s+\w+\s*)?from\s*["']@\/lib\/(?:space-recipients|tags)["']/m;
  return (
    declared.test(source) ||
    listed.test(source) ||
    starFromHelperModule.test(source)
  );
};

describe("server action boundary", () => {
  it("server/*.ts are not server-action modules", () => {
    for (const file of [
      "server/pinned-task.ts",
      "server/list-pin.ts",
      "lib/page-metadata.ts",
      "scripts/admin-cli.ts",
    ]) {
      expect(USE_SERVER.test(read(file)), file).toBe(false);
    }
  });

  it("moved helpers are no longer exported from action modules", () => {
    expect(
      exportsName(read("app/actions/space.ts"), "spaceRecipientUserIds")
    ).toBe(false);
    expect(
      exportsName(read("app/actions/task-tag.ts"), "findOrCreateTagsByNames")
    ).toBe(false);
  });

  it("the export detector catches every export form", () => {
    const name = "spaceRecipientUserIds";
    for (const source of [
      "export async function spaceRecipientUserIds() {}",
      "export function spaceRecipientUserIds() {}",
      "export const spaceRecipientUserIds = async () => [];",
      "export { spaceRecipientUserIds };",
      "export {\n  other,\n  spaceRecipientUserIds as recipients,\n};",
      'export { spaceRecipientUserIds } from "@/lib/space-recipients";',
      'export * from "@/lib/space-recipients";',
    ]) {
      expect(exportsName(source, name), source).toBe(true);
    }
    expect(
      exportsName(
        'import { spaceRecipientUserIds } from "@/lib/space-recipients";',
        name
      )
    ).toBe(false);
  });

  it("the directive detector catches both quote styles", () => {
    for (const source of [
      '"use server";\nimport x from "y";',
      "'use server'\nimport x from 'y';",
      '\n\n  "use server";',
    ]) {
      expect(USE_SERVER.test(source), source).toBe(true);
    }
    expect(USE_SERVER.test("// Internal helpers, not server actions")).toBe(
      false
    );
  });
});
