import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { user } from "@/db/schema";
import {
  AdminChangeError,
  assertAdminChangeAllowed,
  assertNotLastAdminAccount,
} from "@/lib/orbit/admin-change-guard";

type Step = { method: string; arg?: unknown };

// A transaction stand-in: each select() takes the next queued result and
// records every builder call, so the test can see which rows were locked and
// in which order.
function makeTx(queue: unknown[][]) {
  const selects: Step[][] = [];
  const select = () => {
    const steps: Step[] = [];
    selects.push(steps);
    const rows = queue.shift() ?? [];
    const chain: Record<string, unknown> = {};
    for (const method of ["from", "where", "orderBy", "limit", "for"]) {
      chain[method] = (arg?: unknown) => {
        steps.push({ arg, method });
        return chain;
      };
    }
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve);
    return chain;
  };
  return { selects, tx: { select: vi.fn(select) } as never };
}

const admins = (...ids: string[]) => ids.map((id) => ({ id }));
const target = (id: string, role = "user", banned = false) => [
  { banned, id, role },
];

async function message(promise: Promise<void>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AdminChangeError);
    return (error as Error).message;
  }
  return "";
}

describe("the live admin lock query", () => {
  async function liveAdminSteps(
    run: (tx: never) => Promise<void>,
    queue: unknown[][]
  ) {
    const { tx, selects } = makeTx(queue);
    await run(tx);
    return selects[0];
  }

  it("selects admin AND not banned, ordered by id, FOR NO KEY UPDATE", async () => {
    const steps = await liveAdminSteps(
      (tx) =>
        assertAdminChangeAllowed(tx, {
          actorId: "a1",
          change: "ban",
          targetId: "u1",
        }),
      [admins("a1", "a2"), target("u1")]
    );

    expect(steps.map((s) => s.method)).toEqual([
      "from",
      "where",
      "orderBy",
      "for",
    ]);

    const where = steps.find((s) => s.method === "where")?.arg as SQL;
    const { sql, params } = new PgDialect().sqlToQuery(where);
    expect(sql).toContain('"user"."role" = $1');
    expect(sql).toContain('"user"."banned" = $2');
    expect(sql).toContain(" and ");
    expect(params).toEqual(["admin", false]);

    // Locking in id order is what keeps two admins acting on each other from
    // deadlocking. NO KEY UPDATE still excludes a second guard, a role or ban
    // UPDATE and a user DELETE, but not the FOR KEY SHARE lock a foreign-key
    // insert takes (a sign-in's session row), so a long purge does not stall
    // admin sign-ins.
    expect(steps.find((s) => s.method === "orderBy")?.arg).toBe(user.id);
    expect(steps.find((s) => s.method === "for")?.arg).toBe("no key update");
  });

  it("the account-deletion variant locks the same rows the same way", async () => {
    const steps = await liveAdminSteps(
      (tx) => assertNotLastAdminAccount(tx, "u1"),
      [admins("a1", "a2")]
    );

    expect(steps.map((s) => s.method)).toEqual([
      "from",
      "where",
      "orderBy",
      "for",
    ]);
    const where = steps.find((s) => s.method === "where")?.arg as SQL;
    expect(new PgDialect().sqlToQuery(where).params).toEqual(["admin", false]);
    expect(steps.find((s) => s.method === "orderBy")?.arg).toBe(user.id);
    expect(steps.find((s) => s.method === "for")?.arg).toBe("no key update");
  });
});

describe("assertAdminChangeAllowed", () => {
  it("refuses a target that does not exist", async () => {
    const { tx } = makeTx([admins("a1", "a2"), []]);
    const text = await message(
      assertAdminChangeAllowed(tx, {
        actorId: "a1",
        change: "delete",
        targetId: "ghost",
      })
    );
    expect(text).toBe("User not found.");
  });

  it("refuses when the acting admin lost admin access in the meantime", async () => {
    // a1 and a2 acted on each other at once; a1's demotion committed first.
    const { tx } = makeTx([admins("a1"), target("a1", "admin")]);
    const text = await message(
      assertAdminChangeAllowed(tx, {
        actorId: "a2",
        change: "demote",
        targetId: "a1",
      })
    );
    expect(text).toBe(
      "Your admin access ended. Reload the page to sign in again."
    );
  });

  it("refuses to demote, ban or delete the last live admin", async () => {
    for (const change of ["demote", "ban", "delete"] as const) {
      const { tx } = makeTx([admins("a1"), target("a1", "admin")]);
      const text = await message(
        assertAdminChangeAllowed(tx, {
          actorId: "a1",
          change,
          targetId: "a1",
        })
      );
      expect(text, change).toContain("last active admin");
    }
  });

  it("allows removing one of two live admins", async () => {
    for (const change of ["demote", "ban", "delete"] as const) {
      const { tx } = makeTx([admins("a1", "a2"), target("a2", "admin")]);
      await expect(
        assertAdminChangeAllowed(tx, {
          actorId: "a1",
          change,
          targetId: "a2",
        })
      ).resolves.toBeUndefined();
    }
  });

  it("a banned admin is not counted, so acting on a plain user is fine", async () => {
    const { tx } = makeTx([admins("a1"), target("u1")]);
    await expect(
      assertAdminChangeAllowed(tx, {
        actorId: "a1",
        change: "delete",
        targetId: "u1",
      })
    ).resolves.toBeUndefined();
  });

  it("promote and unban never hit the last-admin rule", async () => {
    for (const change of ["promote", "unban"] as const) {
      const { tx } = makeTx([admins("a1"), target("a1", "admin")]);
      await expect(
        assertAdminChangeAllowed(tx, {
          actorId: "a1",
          change,
          targetId: "a1",
        })
      ).resolves.toBeUndefined();
    }
  });
});

describe("assertNotLastAdminAccount", () => {
  it("refuses when the user is the only live admin", async () => {
    const { tx } = makeTx([admins("a1")]);
    const text = await message(assertNotLastAdminAccount(tx, "a1"));
    expect(text).toContain("only active admin");
  });

  it("allows an admin when another live admin remains", async () => {
    const { tx } = makeTx([admins("a1", "a2")]);
    await expect(
      assertNotLastAdminAccount(tx, "a1")
    ).resolves.toBeUndefined();
  });

  it("allows anyone who is not a live admin", async () => {
    // One live admin exists, but it is somebody else (or a banned admin who is
    // not in the live set).
    const { tx } = makeTx([admins("a1")]);
    await expect(
      assertNotLastAdminAccount(tx, "u1")
    ).resolves.toBeUndefined();
  });

  it("allows deleting when there are no live admins at all", async () => {
    const { tx } = makeTx([[]]);
    await expect(
      assertNotLastAdminAccount(tx, "u1")
    ).resolves.toBeUndefined();
  });
});
