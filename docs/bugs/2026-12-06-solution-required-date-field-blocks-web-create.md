# Solution: only MCP actors get their custom field values coerced at create

## What changed

`prepareCustomFieldValues` now calls `coerceMcpValue` only when `actor.source === "mcp"`. For any other actor the raw value goes straight to `validateCustomFieldValue`, which is what `setCustomFieldValue` already did for a web actor. Resolving the field references, the duplicate and archived checks, and the 50-entry cap are unchanged.

## Files touched

- `lib/services/custom-field-service.ts`
- `lib/services/custom-field-service.test.ts` (a web actor's ISO instant and option ids pass as they are; a web actor's labels are not coerced)
- `lib/services/task-service-web-date.test.ts` (new: the real hook through `createTask` and `createSubtask`; a web actor with an ISO instant on a required DATE field stores the value; an MCP actor with the same instant is still refused and nothing is written)

## Why it works

The validator is the one place that knows what a stored value looks like, and it already accepts the ISO instant the field editor sends. The coercion is a convenience for MCP callers, so it stays on that path. An MCP caller keeps the `YYYY-MM-DD` rule, and a web caller can no longer be refused for sending what the web editors produce.
