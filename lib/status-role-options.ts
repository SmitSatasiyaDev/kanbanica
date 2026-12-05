// How the status settings form treats a status's role next to its type.
// Pure and client-safe.
//
// A role fits one status type only (ROLE_STATUS_TYPE). While a row is being
// edited, `picked` is what the user chose in the Role select: undefined until
// they touch it, null for "None".

import type { StatusRole, StatusType } from "@/lib/status-templates";
import {
  ROLE_STATUS_TYPE,
  roleFitsType,
  STATUS_ROLES,
} from "@/lib/status-templates";

export const NO_ROLE_VALUE = "none";

export function roleOptionsForType(type: StatusType): StatusRole[] {
  return STATUS_ROLES.filter((role) => ROLE_STATUS_TYPE[role] === type);
}

export function roleValue(role: StatusRole | null): string {
  return role ?? NO_ROLE_VALUE;
}

export function roleFromValue(value: string): StatusRole | null {
  return (STATUS_ROLES as readonly string[]).includes(value)
    ? (value as StatusRole)
    : null;
}

// The role the select shows for the type being edited. An explicit None stays
// None. A pick that fits the type wins. Otherwise (no pick, or a pick the type
// has moved away from) the saved role, when it fits: the save leaves the role
// out in that case, so the server keeps it. None when nothing fits.
export function shownRole(
  picked: StatusRole | null | undefined,
  saved: StatusRole | null,
  type: StatusType
): StatusRole | null {
  if (picked === null) {
    return null;
  }
  if (picked !== undefined && roleFitsType(picked, type)) {
    return picked;
  }
  return saved && roleFitsType(saved, type) ? saved : null;
}

// True when saving will clear the saved role: the save leaves the role out
// (no pick, or a pick that no longer fits) and the saved role does not fit
// the type, so the server sets it to None (`roleCleared`). An explicit None
// or a pick that fits is the user's own choice and clears nothing.
export function roleClearsOnSave(
  picked: StatusRole | null | undefined,
  saved: StatusRole | null,
  type: StatusType
): boolean {
  if (picked === null || (picked !== undefined && roleFitsType(picked, type))) {
    return false;
  }
  return saved !== null && !roleFitsType(saved, type);
}

// The role field of the save call. Left out until the user picks one, so the
// server decides: it keeps a role that fits the new type and clears one that
// does not (`roleCleared`). A pick that stopped fitting is left out for the
// same reason.
export function roleToSend(
  picked: StatusRole | null | undefined,
  type: StatusType
): { role?: StatusRole | null } {
  if (picked === undefined) {
    return {};
  }
  if (picked === null || roleFitsType(picked, type)) {
    return { role: picked };
  }
  return {};
}
