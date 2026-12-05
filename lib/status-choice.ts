// What the "Statuses" field of the create project and create list dialogs
// holds, and what it sends. Pure and client-safe.
//
// The field's value is `template:<id>` for a template, or a project id for
// "copy the statuses of that project". The action gets one of `statusTemplate`
// or `copyStatusesFrom`, never both.

import type { StatusTemplateId } from "@/lib/status-templates";
import { STATUS_TEMPLATE_IDS } from "@/lib/status-templates";

const TEMPLATE_PREFIX = "template:";

export const STATUS_CHOICE_DEFAULT = `${TEMPLATE_PREFIX}default`;

export type StatusChoiceInput =
  | { statusTemplate: StatusTemplateId }
  | { copyStatusesFrom: string };

export function templateChoiceValue(id: StatusTemplateId): string {
  return `${TEMPLATE_PREFIX}${id}`;
}

function templateIdOf(value: string): StatusTemplateId | null {
  if (!value.startsWith(TEMPLATE_PREFIX)) {
    return null;
  }
  const id = value.slice(TEMPLATE_PREFIX.length);
  return (STATUS_TEMPLATE_IDS as readonly string[]).includes(id)
    ? (id as StatusTemplateId)
    : null;
}

// A value that is not a known template and not a current copy source (a
// project that vanished while the dialog was open) falls back to the default,
// so the trigger is never blank and a stale id is never submitted.
export function normalizeStatusChoice(
  value: string,
  sourceIds: readonly string[]
): string {
  if (templateIdOf(value) || sourceIds.includes(value)) {
    return value;
  }
  return STATUS_CHOICE_DEFAULT;
}

export function statusChoiceInput(
  value: string,
  sourceIds: readonly string[]
): StatusChoiceInput {
  const normalized = normalizeStatusChoice(value, sourceIds);
  const template = templateIdOf(normalized);
  return template
    ? { statusTemplate: template }
    : { copyStatusesFrom: normalized };
}
