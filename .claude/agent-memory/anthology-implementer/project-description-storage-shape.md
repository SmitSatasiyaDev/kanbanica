---
name: 'Task description is an object or a JSON string'
description: 'The web editor saves a JSON string and MCP saves an object; read both through asDoc'
metadata:
  type: project
  modified: 2026-12-05
---

The task description jsonb column holds a Tiptap object when MCP wrote it and a JSON string when the web editor did. Why: the editor stringifies on change and older rows were never normalized. How to apply: read it through asDoc in lib/description-sections.ts (or toTiptapDoc in lib/notes.ts) and write an object. The task panels already accept both.
