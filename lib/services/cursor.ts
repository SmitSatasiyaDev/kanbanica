import { z } from "zod";

// Opaque paging cursors for the list services. A cursor is base64url JSON of a
// keyset position (the sort key of the last row returned plus its id), never a
// bare offset, so a row added or removed between two pages cannot shift later
// pages. Every cursor carries a kind tag, so a cursor from one list cannot be
// used on another.

export const INVALID_CURSOR_ERROR = "Invalid cursor";

const MAX_CURSOR_LENGTH = 1000;

export type CursorKind =
  | "my_tasks"
  | "agent_tasks"
  | "search"
  | "projects"
  | "lists"
  | "members"
  | "notifications"
  | "sprint_tasks"
  | "comments"
  | "tags"
  | "tasks_updated"
  | "tasks_created"
  | "tasks_position"
  | "waiting";

export function encodeCursor(kind: CursorKind, position: object): string {
  return Buffer.from(JSON.stringify({ k: kind, ...position }), "utf8").toString(
    "base64url"
  );
}

// Decodes and checks a cursor against the shape for its kind. Returns null for
// anything that is not exactly what `encodeCursor` produces: bad base64, bad
// JSON, the wrong kind, or fields of the wrong type.
export function decodeCursor<S extends z.ZodType>(
  kind: CursorKind,
  raw: string,
  shape: S
): z.infer<S> | null {
  if (
    typeof raw !== "string" ||
    raw.length === 0 ||
    raw.length > MAX_CURSOR_LENGTH ||
    !/^[A-Za-z0-9_-]+$/.test(raw)
  ) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    (parsed as { k?: unknown }).k !== kind
  ) {
    return null;
  }
  const { k: _kind, ...rest } = parsed as Record<string, unknown>;
  const checked = shape.safeParse(rest);
  return checked.success ? checked.data : null;
}

// Shapes shared by the cursors. Dates are `YYYY-MM-DD` calendar days; instants
// are the database's own text form of a timestamp, kept as text so no
// precision is lost on the way through JavaScript.
export const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// `YYYY-MM-DD[ T]HH:MM:SS[.ffffff][Z | +HH[[:]MM]]`: the database's text form of
// a timestamp, or ISO 8601.
// The pattern has no capture groups: the fixed-width head is read by position
// and the offset by its own pattern (the compile target has no named groups).
const INSTANT_PATTERN =
  /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/u;
const OFFSET_PATTERN = /[+-]\d{2}(?::?\d{2})?$/u;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

// A cursor is client input that goes into a `::timestamptz` cast, so the text
// has to be a date and a time that exist: a made-up one would fail inside the
// query instead of reading as an invalid cursor. The offset limit is the one
// Postgres applies (up to 15:59).
export function isRealInstant(value: string): boolean {
  if (!INSTANT_PATTERN.test(value)) {
    return false;
  }
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const hour = Number(value.slice(11, 13));
  const minute = Number(value.slice(14, 16));
  const second = Number(value.slice(17, 19));
  // No offset (or `Z`) counts as 0. The sign takes one character, then the
  // hours, then the minutes with or without a colon.
  const offset = OFFSET_PATTERN.exec(value)?.[0] ?? "";
  const offsetHour = offset ? Number(offset.slice(1, 3)) : 0;
  const offsetMinute = offset.length > 3 ? Number(offset.slice(-2)) : 0;
  return (
    year >= 1 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month) &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    offsetHour <= 15 &&
    offsetMinute <= 59
  );
}

export const instantString = z
  .string()
  .max(64)
  .refine(isRealInstant, "not a real timestamp");
export const idString = z.string().min(1).max(200);

// Fetches one row more than `limit` so the caller knows whether another page
// exists without a second query.
export function pageOf<T>(
  rows: T[],
  limit: number
): { items: T[]; hasMore: boolean } {
  return rows.length > limit
    ? { items: rows.slice(0, limit), hasMore: true }
    : { items: rows, hasMore: false };
}

const sortInt = z.number().int().min(-2_147_483_648).max(2_147_483_647);

// Due end day, due start day (null = no date, sorted last), task id.
const dueSortPosition = z.object({
  e: dayString.nullable(),
  s: dayString.nullable(),
  id: idString,
});

// One shape per list. Short keys keep the cursors small.
export const cursorShapes = {
  my_tasks: dueSortPosition,
  // The tasks assigned to an agent: sorted like my_tasks, kept apart by kind.
  agent_tasks: dueSortPosition,
  // Last update (text form), task id.
  search: z.object({ u: instantString, id: idString }),
  // Workspace id, order index, project id.
  projects: z.object({ w: idString, o: sortInt, i: idString }),
  // Order index, list id.
  lists: z.object({ o: sortInt, i: idString }),
  // Name, user id.
  members: z.object({ n: z.string().max(500), i: idString }),
  // Created at (text form), notification id.
  notifications: z.object({ c: instantString, i: idString }),
  // Order index, task id.
  sprint_tasks: z.object({ o: sortInt, i: idString }),
  // Created at (text form), comment id.
  comments: z.object({ c: instantString, i: idString }),
  // Tag name, tag id.
  tags: z.object({ n: z.string().max(500), i: idString }),
  // The card list (list_tasks), one kind per order so a cursor can't be
  // replayed with another order. Last update, task id.
  tasks_updated: z.object({ u: instantString, id: idString }),
  // Created at, task id.
  tasks_created: z.object({ c: instantString, id: idString }),
  // Board order: status order index, task order index, task id.
  tasks_position: z.object({ s: sortInt, o: sortInt, id: idString }),
  // The waiting-on-owner queue, oldest wait first: the wait start as epoch
  // milliseconds (digits only), task id.
  waiting: z.object({ w: z.string().regex(/^\d{1,16}$/u), id: idString }),
} as const;

// Decodes a cursor of the given kind with its own shape.
export function readCursor<K extends keyof typeof cursorShapes>(
  kind: K,
  raw: string
): z.infer<(typeof cursorShapes)[K]> | null {
  return decodeCursor(kind, raw, cursorShapes[kind]) as z.infer<
    (typeof cursorShapes)[K]
  > | null;
}
