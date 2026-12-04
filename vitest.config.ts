import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["**/*.test.ts"],
    // .claude/ holds local agent worktrees with their own node_modules and
    // copies of the test suite; never collect tests from there.
    exclude: ["node_modules/**", ".next/**", ".claude/**"],
  },
});
