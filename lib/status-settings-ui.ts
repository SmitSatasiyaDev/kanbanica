// Words on the status settings and the Statuses field, kept out of the
// components so they can be tested. Pure and client-safe.

import type { StatusRole, StatusTemplateId } from "@/lib/status-templates";
import { STATUS_ROLE_LABELS, STATUS_TEMPLATES } from "@/lib/status-templates";

function sameWords(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * The role shown beside a status row, as "Role: In progress". Null when the
 * status has no role, or when its name already says the same ("Todo" with the
 * Todo role), where the text would only repeat the name.
 */
export function roleBadgeText(
  statusName: string,
  role: StatusRole | null
): string | null {
  if (!role) {
    return null;
  }
  const label = STATUS_ROLE_LABELS[role];
  return sameWords(statusName, label) ? null : `Role: ${label}`;
}

/**
 * A template in the Statuses select: its name and how many statuses it has,
 * for example "Full workflow (9 statuses)". The count comes from the template,
 * and the chips under the select list the names.
 */
export function templateShortLabel(template: StatusTemplateId): string {
  const { label, seeds } = STATUS_TEMPLATES[template];
  const name = label.replace(/\s*\(.*\)\s*$/u, "");
  return `${name} (${seeds.length} ${seeds.length === 1 ? "status" : "statuses"})`;
}
