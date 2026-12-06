import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  executed: [] as unknown[],
  inserted: [] as unknown[],
  sequenceValue: 1,
  openCount: 0,
  order: [] as string[],
}));

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/email", () => ({ enqueueEmail: vi.fn() }));
vi.mock("@/lib/email/templates/support-ticket-created", () => ({
  supportTicketCreatedTemplate: async () => ({ html: "", text: "" }),
}));
vi.mock("@/lib/email/templates/support-ticket-reply", () => ({
  supportTicketReplyTemplate: async () => ({ html: "", text: "" }),
}));
vi.mock("@/lib/db", () => {
  const tx = {
    select: () => ({
      from: () => ({
        where: async () => {
          h.order.push("count");
          return [{ openCount: h.openCount }];
        },
      }),
    }),
    execute: async (query: unknown) => {
      h.order.push("sequence");
      h.executed.push(query);
      return [{ nextNum: h.sequenceValue }];
    },
    insert: () => ({
      values: async (row: unknown) => {
        h.inserted.push(row);
      },
    }),
  };
  return {
    db: { transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) },
  };
});

import { createTicket } from "./tickets";

const dialect = new PgDialect();
const render = (query: unknown) =>
  dialect
    .sqlToQuery(query as SQL)
    .sql.replace(/\s+/g, " ")
    .trim();

describe("createTicket numbering", () => {
  beforeEach(() => {
    h.executed.length = 0;
    h.inserted.length = 0;
    h.sequenceValue = 1;
    h.openCount = 0;
    h.order.length = 0;
  });

  it("takes the sequence lock before it counts open tickets", async () => {
    // The sequence upsert serializes concurrent creates. Counting first would
    // let two creates by one user both see 4 open tickets and both pass.
    await createTicket({
      userId: "u1",
      userEmail: "u1@example.test",
      subject: "Ordering check",
      body: "Counting must happen after the sequence row is locked.",
      category: "GENERAL",
    });

    expect(h.order.slice(0, 2)).toEqual(["sequence", "count"]);
  });

  it("refuses at the open-ticket limit and writes nothing", async () => {
    h.openCount = 5;

    const res = await createTicket({
      userId: "u1",
      userEmail: "u1@example.test",
      subject: "One too many",
      body: "This user already has five open tickets.",
      category: "GENERAL",
    });

    expect(res).toMatchObject({ status: 422 });
    expect(h.inserted).toHaveLength(0);
  });

  it("creates the sequence row on first use instead of failing", async () => {
    await createTicket({
      userId: "u1",
      userEmail: "u1@example.test",
      subject: "A first ticket",
      body: "The very first ticket on a fresh database.",
      category: "GENERAL",
    });

    // A fresh database has no support_ticket_sequence row, so a bare UPDATE
    // matches nothing and returns no row. One statement must insert the row or
    // bump it, and it must do so atomically so two first tickets cannot share
    // a number.
    expect(h.executed).toHaveLength(1);
    const text = render(h.executed[0]);
    expect(text).toContain("INSERT INTO support_ticket_sequence");
    expect(text).toContain("ON CONFLICT (id) DO UPDATE");
    expect(text).toContain("RETURNING");
  });

  it("formats the returned number as TKT-0001", async () => {
    const res = await createTicket({
      userId: "u1",
      userEmail: "u1@example.test",
      subject: "A first ticket",
      body: "The very first ticket on a fresh database.",
      category: "GENERAL",
    });

    expect(res).toMatchObject({ ticket: { ticketNumber: "TKT-0001" } });
  });

  it("pads larger numbers", async () => {
    h.sequenceValue = 123;
    const res = await createTicket({
      userId: "u1",
      userEmail: "u1@example.test",
      subject: "Another ticket",
      body: "A later ticket with a higher number.",
      category: "GENERAL",
    });

    expect(res).toMatchObject({ ticket: { ticketNumber: "TKT-0123" } });
  });
});
