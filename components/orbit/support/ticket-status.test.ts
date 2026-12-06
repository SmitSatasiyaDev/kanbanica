import { describe, expect, it } from "vitest";
import {
  SUBJECT_HEADER_FIT,
  subjectNeedsFullText,
  TICKET_STATUSES,
  ticketApiUrl,
  ticketMessageTone,
  ticketStatusLabel,
} from "./ticket-status";

describe("ticketApiUrl", () => {
  it("builds the admin ticket URL", () => {
    expect(ticketApiUrl("abc")).toBe("/api/admin/tickets/abc");
    expect(ticketApiUrl("abc", "/messages")).toBe(
      "/api/admin/tickets/abc/messages"
    );
  });

  it("encodes the id so it cannot reach another path", () => {
    expect(ticketApiUrl("..%2Fusers%2Fx")).toBe(
      "/api/admin/tickets/..%252Fusers%252Fx"
    );
    expect(ticketApiUrl("a/b", "/status")).toBe(
      "/api/admin/tickets/a%2Fb/status"
    );
    expect(ticketApiUrl("a?b#c")).toBe("/api/admin/tickets/a%3Fb%23c");
  });
});

describe("subjectNeedsFullText", () => {
  it("is false for a short subject the header shows whole", () => {
    expect(subjectNeedsFullText("Cannot log in")).toBe(false);
  });

  it("is true once the header may clamp it", () => {
    expect(subjectNeedsFullText("x".repeat(SUBJECT_HEADER_FIT))).toBe(false);
    expect(subjectNeedsFullText("x".repeat(SUBJECT_HEADER_FIT + 1))).toBe(true);
  });
});

describe("ticket status", () => {
  it("lists the three statuses in workflow order", () => {
    expect([...TICKET_STATUSES]).toEqual(["OPEN", "IN_PROGRESS", "CLOSED"]);
  });

  it("labels each status in sentence case", () => {
    expect(ticketStatusLabel("OPEN")).toBe("Open");
    expect(ticketStatusLabel("IN_PROGRESS")).toBe("In progress");
    expect(ticketStatusLabel("CLOSED")).toBe("Closed");
  });

  it("returns an unknown status as given", () => {
    expect(ticketStatusLabel("ESCALATED")).toBe("ESCALATED");
    expect(ticketStatusLabel("")).toBe("");
  });
});

describe("ticketMessageTone", () => {
  it("gives an internal note priority over the admin tone", () => {
    expect(ticketMessageTone({ isAdmin: true, isInternalNote: true })).toBe(
      "note"
    );
  });

  it("marks an admin reply as admin", () => {
    expect(ticketMessageTone({ isAdmin: true, isInternalNote: false })).toBe(
      "admin"
    );
  });

  it("marks everything else as the user", () => {
    expect(ticketMessageTone({ isAdmin: false, isInternalNote: false })).toBe(
      "user"
    );
  });

  it("treats a note from a non-admin author as a note", () => {
    expect(ticketMessageTone({ isAdmin: false, isInternalNote: true })).toBe(
      "note"
    );
  });
});
