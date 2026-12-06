export const TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "CLOSED"] as const;

export type TicketStatus = (typeof TICKET_STATUSES)[number];

const STATUS_LABELS: Record<TicketStatus, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  CLOSED: "Closed",
};

// An unknown value comes back as given, so a status added later still renders.
export function ticketStatusLabel(status: string): string {
  return (STATUS_LABELS as Record<string, string>)[status] ?? status;
}

// The admin ticket API URL for an id taken from the route. The id is encoded so
// a crafted `%2F` id cannot reach another /api/admin path.
export function ticketApiUrl(id: string, tail = ""): string {
  return `/api/admin/tickets/${encodeURIComponent(id)}${tail}`;
}

// The page header clamps its title to two lines, which at 390 px is about 56
// characters. Up to this length the header shows the subject whole.
export const SUBJECT_HEADER_FIT = 50;

export function subjectNeedsFullText(subject: string): boolean {
  return subject.length > SUBJECT_HEADER_FIT;
}

export type TicketMessageTone = "note" | "admin" | "user";

// An internal note wins over the admin tone: a note is always written by an
// admin, and it must never look like a reply the user can see.
export function ticketMessageTone(message: {
  isAdmin: boolean;
  isInternalNote: boolean;
}): TicketMessageTone {
  if (message.isInternalNote) {
    return "note";
  }
  return message.isAdmin ? "admin" : "user";
}
