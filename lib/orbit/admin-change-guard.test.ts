import { describe, expect, it, vi } from "vitest";
import {
  AdminChangeError,
  assertAdminChangeAllowed,
} from "@/lib/orbit/admin-change-guard";

// A transaction stand-in: each select() takes the next queued result. Records
// whether the live-admin select asked for a row lock.
function makeTx(queue: unknown[][]) {
  const calls = { forUpdate: 0, selects: 0 };
  const select = () => {
    calls.selects += 1;
    const rows = queue.shift() ?? [];
    const chain: Record<string, unknown> = {};
    for (const m of ["from", "where", "orderBy", "limit"]) {
      chain[m] = () => chain;
    }
    chain.for = (mode: string) => {
      if (mode === "update") {
        calls.forUpdate += 1;
      }
      return chain;
    };
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve);
    return chain;
  };
  return { calls, tx: { select: vi.fn(select) } as never };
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

describe("assertAdminChangeAllowed", () => {
  it("locks the live admin rows FOR UPDATE", async () => {
    const { tx, calls } = makeTx([admins("a1", "a2"), target("u1")]);
    await assertAdminChangeAllowed(tx, {
      actorId: "a1",
      change: "ban",
      targetId: "u1",
    });
    expect(calls.forUpdate).toBe(1);
  });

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
    expect(text).toBe("Your admin access ended. Reload the page to sign in again.");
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
