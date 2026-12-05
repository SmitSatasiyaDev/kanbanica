import { createId } from "@paralleldrive/cuid2";
import { customFieldValue } from "@/db/schema";
import type { db } from "@/lib/db";
import type { Actor } from "@/lib/services/actor";

// One custom field value a caller gives on create. `field` is the definition's
// id or its slug.
export type CustomFieldInput = { field: string; value: unknown };

// A value that passed validation, keyed by the resolved definition id.
export type ValidatedFieldValue = { fieldId: string; value: unknown };

// Resolves and validates the custom field values of a new card against the
// fields that apply at its location. Called by createTask and createSubtask
// before the transaction opens, so a bad value writes nothing.
//
// Placeholder: no values pass with no query, and any value is refused as
// unknown until the real check replaces this body.
export async function prepareCustomFieldValues(
  _actor: Actor,
  _where: { workspaceId: string; spaceId: string; listId: string | null },
  input: CustomFieldInput[]
): Promise<
  { ok: true; values: ValidatedFieldValue[] } | { error: string; code?: string }
> {
  if (input.length === 0) {
    return { ok: true, values: [] };
  }
  return { error: "Field not found" };
}

// Stores validated values for a task created in this transaction. Runs after the
// task row and its tags, on the same transaction handle.
export async function insertCustomFieldValues(
  tx: Pick<typeof db, "insert">,
  taskId: string,
  values: ValidatedFieldValue[]
): Promise<void> {
  if (values.length === 0) {
    return;
  }
  await tx.insert(customFieldValue).values(
    values.map((entry) => ({
      id: createId(),
      taskId,
      fieldId: entry.fieldId,
      value: entry.value,
    }))
  );
}
