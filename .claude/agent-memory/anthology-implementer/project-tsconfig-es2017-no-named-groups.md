---
name: 'No named regex groups: tsconfig target is ES2017'
description: 'Biome asks for named capture groups but tsc rejects them with TS1503 at target ES2017'
metadata:
  type: project
  modified: 2026-12-05
---

Named capture groups in a regex literal fail pnpm typecheck with TS1503 because tsconfig.json targets ES2017, while biome lint/style/useNamedCaptureGroup asks for them. Why: the two tools disagree and typecheck is the gate. How to apply: use plain groups with the u flag and note group order in a comment; the lint finding is advisory and lib/services/cursor.ts already has the same ones.
