# Bug: a required DATE custom field blocks creating a task or subtask on the web

## Symptom

When a card template required a DATE custom field, the create dialog could not create the card. The user picked a date, pressed Create, and got "DATE values are written as YYYY-MM-DD." The same happened for a subtask created through the same dialog. A DATE field that was not required but was filled in failed the same way.

## Where

`prepareCustomFieldValues` in `lib/services/custom-field-service.ts`, called by `createTask` and `createSubtask` in `lib/services/task-service.ts`. The web create dialog (`components/task/create-task-modal.tsx`) sends each value as the field editor produces it: an ISO instant for a DATE, option ids for selects.

## Root cause

Create-time values went through `coerceMcpValue` (`lib/custom-fields/mcp-values.ts`) for every actor. That function exists for MCP callers, who write labels, `YYYY-MM-DD` and "me", and it rejects anything that is not a plain day for a DATE field. `setCustomFieldValue` already limited the coercion to MCP actors, but the create-time path did not, so a web actor's ISO instant was refused before the validator ever saw it.
