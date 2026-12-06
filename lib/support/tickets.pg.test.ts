import { count, like, notLike, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { supportTicket } from "@/db/schema";
import { db, dbClient } from "@/lib/db";

// The ticket number comes from one upsert on support_ticket_sequence, and the
// open-ticket limit is only atomic because that upsert serializes creates. The
// mocked tests can only read the SQL; this runs it on a real Postgres with the
// migrations applied, including a fresh database with no sequence row.
// Off by default: set SUPPORT_TICKET_PG_TEST=1 and DATABASE_URL to a scratch
// database. DATABASE_URL must be set explicitly: lib/env.ts falls back to the
// developer's dev database when it is unset, and this test must never write
// there. It writes tickets for users with the "tkpg-" id prefix, empties
// support_ticket_sequence (so the first ticket is the fresh-database case) and
// deletes its rows afterwards.
const enabled =
  process.env.SUPPORT_TICKET_PG_TEST === "1" &&
  Boolean(process.env.DATABASE_URL);

vi.mock("@/lib/email", () => ({ enqueueEmail: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/email/templates/support-ticket-created", () => ({
  supportTicketCreatedTemplate: async () => ({ html: "", text: "" }),
}));
vi.mock("@/lib/email/templates/support-ticket-reply", () => ({
  supportTicketReplyTemplate: async () => ({ html: "", text: "" }),
}));

async function cleanup() {
  await db.delete(supportTicket).where(like(supportTicket.userId, "tkpg-%"));
  await db.execute(sql`DELETE FROM support_ticket_sequence`);
}

function input(userId: string, n: number) {
  return {
    userId,
    userEmail: `${userId}@example.test`,
    subject: `Concurrent ticket ${n}`,
    body: `Checking ticket numbering on a real database, ticket ${n}.`,
    category: "GENERAL" as const,
  };
}

describe.skipIf(!enabled)("support ticket numbering on a real Postgres", () => {
  beforeAll(async () => {
    // The test restarts numbering at TKT-0001, so a ticket from anywhere else
    // would collide with it. Say so instead of failing on a unique index.
    const [foreign] = await db
      .select({ n: count() })
      .from(supportTicket)
      .where(notLike(supportTicket.userId, "tkpg-%"));
    if (foreign.n > 0) {
      throw new Error(
        "SUPPORT_TICKET_PG_TEST needs a scratch database with no other support tickets."
      );
    }
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await dbClient.end();
  });

  it("gives concurrent first tickets distinct numbers on a database with no sequence row", async () => {
    const { createTicket } = await import("./tickets");
    await cleanup();

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((n) => createTicket(input(`tkpg-user-${n}`, n)))
    );

    const numbers = results.map((r) =>
      "ticket" in r ? r.ticket.ticketNumber : `error: ${r.error}`
    );
    expect(new Set(numbers).size).toBe(5);
    expect([...numbers].sort()).toEqual([
      "TKT-0001",
      "TKT-0002",
      "TKT-0003",
      "TKT-0004",
      "TKT-0005",
    ]);
  });

  it("lets only five of ten simultaneous creates by one user through", async () => {
    const { createTicket, OPEN_TICKET_LIMIT } = await import("./tickets");
    await cleanup();

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, n) =>
        createTicket(input("tkpg-user-burst", n))
      )
    );

    const created = results.filter((r) => "ticket" in r);
    const refused = results.filter((r) => "error" in r);
    expect(created).toHaveLength(OPEN_TICKET_LIMIT);
    expect(refused).toHaveLength(10 - OPEN_TICKET_LIMIT);

    // A refused create rolls back, so it burns no number: the five tickets
    // that exist use TKT-0001 to TKT-0005 with no gap.
    const rows = await db
      .select({ n: supportTicket.ticketNumber })
      .from(supportTicket)
      .where(like(supportTicket.userId, "tkpg-user-burst"));
    expect(rows.map((r) => r.n).sort()).toEqual([
      "TKT-0001",
      "TKT-0002",
      "TKT-0003",
      "TKT-0004",
      "TKT-0005",
    ]);
  });
});
