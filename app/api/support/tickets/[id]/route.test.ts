import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: vi.fn(),
}));

// One full ticket row and one full message row, as the table holds them. The
// mocked select() hands back only the columns the route asks for, so the test
// sees exactly what the route would send to the browser.
const TICKET_ROW = {
  id: "t1",
  userId: "u1",
  ticketNumber: "TKT-0001",
  subject: "Cannot upload",
  status: "IN_PROGRESS",
  category: "TECHNICAL",
  assignedTo: "admin-1",
  closedAt: null,
  closedReason: null,
  createdAt: new Date("2026-12-06T00:00:00Z"),
  updatedAt: new Date("2026-12-06T01:00:00Z"),
};
const MESSAGE_ROW = {
  id: "m1",
  ticketId: "t1",
  authorId: "admin-1",
  isAdmin: true,
  isInternalNote: false,
  body: "We are on it",
  createdAt: new Date("2026-12-06T01:00:00Z"),
};

function pick(row: Record<string, unknown>, fields?: Record<string, unknown>) {
  if (!fields) {
    return row;
  }
  return Object.fromEntries(Object.keys(fields).map((key) => [key, row[key]]));
}

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.session } } }));
vi.mock("@/lib/support/tickets", () => ({ closeTicketByUser: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    select: (fields?: Record<string, unknown>) => ({
      from: (table: { _?: { name?: string } } & Record<string, unknown>) => {
        const isMessage = "isInternalNote" in table;
        const row = isMessage ? MESSAGE_ROW : TICKET_ROW;
        const result = [pick(row, fields)];
        return {
          where: () => ({
            limit: async () => result,
            orderBy: async () => result,
          }),
        };
      },
    }),
  },
}));

import { GET } from "./route";

describe("GET /api/support/tickets/[id]", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    h.session.mockResolvedValue({ user: { id: "u1", email: "u@x.io" } });
  });

  it("answers 401 without a session", async () => {
    h.session.mockResolvedValue(null);

    const res = await GET({} as never, {
      params: Promise.resolve({ id: "t1" }),
    });

    expect(res.status).toBe(401);
  });

  it("does not return the admin author id or the assignee", async () => {
    const res = await GET({} as never, {
      params: Promise.resolve({ id: "t1" }),
    });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.ticket).not.toHaveProperty("assignedTo");
    expect(json.messages[0]).not.toHaveProperty("authorId");
    expect(JSON.stringify(json)).not.toContain("admin-1");
  });

  it("keeps what the page shows: isAdmin, body, dates, number, status", async () => {
    const res = await GET({} as never, {
      params: Promise.resolve({ id: "t1" }),
    });
    const json = await res.json();

    expect(json.messages[0]).toMatchObject({
      id: "m1",
      isAdmin: true,
      body: "We are on it",
    });
    expect(json.messages[0]).toHaveProperty("createdAt");
    expect(json.ticket).toMatchObject({
      id: "t1",
      ticketNumber: "TKT-0001",
      subject: "Cannot upload",
      status: "IN_PROGRESS",
      category: "TECHNICAL",
    });
    expect(json.ticket).toHaveProperty("createdAt");
    expect(json.ticket).toHaveProperty("closedAt");
  });
});
