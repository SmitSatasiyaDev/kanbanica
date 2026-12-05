---
name: 'Biome baseline findings in service tests'
description: 'Existing service and test files already fail some biome style rules; do not chase them in new files'
metadata:
  type: project
  modified: 2026-12-05
---

pnpm exec biome check reports useImportsFirst on every test that puts imports under vi.mock (lib/services/task-service-write.test.ts has the same), plus useImportType and noIncrementDecrement in older services. Why: the repo code predates those rules, so "no new findings" cannot mean zero output. How to apply: run biome --write on new files only (never on existing files, it rewrites unrelated lines), fix what it can, and keep the vi.mock then import layout in tests. Task descriptions: the column holds an object (MCP) or a JSON string (web editor); read it through asDoc in lib/description-sections.ts.
