import type { TemplateMissing } from "@/lib/card-templates";
import {
  TEMPLATE_REQUIREMENTS_CODE,
  TEMPLATE_REQUIREMENTS_ERROR,
} from "@/lib/card-templates";
import type { ValidatedFieldValue } from "@/lib/services/custom-field-service";
import type { TaskPriority } from "@/lib/services/task-service";
import type { TaskType } from "@/lib/task-types";

export type { TemplateMissing };
export { TEMPLATE_REQUIREMENTS_CODE, TEMPLATE_REQUIREMENTS_ERROR };

export type TemplateCheckInput = {
  workspaceId: string;
  spaceId: string;
  type: TaskType;
  description: unknown;
  priority: TaskPriority;
  dueDateEnd: string | null;
  assigneeIds: string[];
  tagIds: string[];
  fieldValues: ValidatedFieldValue[];
};

// Fills an empty description from the card type's template and, when the
// template enforces, refuses a create that lacks its required sections or
// fields. Called by createTask and createSubtask for every actor.
//
// Placeholder: it changes nothing and runs no query, so a create behaves
// exactly as before until the real check replaces this body.
export async function applyCardTemplate(input: TemplateCheckInput): Promise<
  | { ok: true; description: unknown }
  | {
      error: string;
      code: typeof TEMPLATE_REQUIREMENTS_CODE;
      missing: TemplateMissing[];
    }
> {
  return { ok: true, description: input.description };
}
