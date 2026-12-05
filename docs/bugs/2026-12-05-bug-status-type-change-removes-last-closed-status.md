# Bug: changing the type of the last closed status leaves a list with no done state

## Symptom

After the only status of type CLOSED in a list is changed to OPEN or ACTIVE, the list has no way to finish a task. `complete_task` (MCP) fails with "This list has no completed status." and the web "complete" action has nothing to move the task to.

## Where it happened

`updateListStatus` in `app/actions/list.ts`.

## Root cause

Only the delete path (`deleteListStatus`) enforced the rule "a list must have at least one closed status". The update path wrote the new `type` without checking whether the status being changed was the last CLOSED one in its list.
