import { and, eq, like, notLike } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { session, user } from "@/db/schema";
import { db, dbClient } from "@/lib/db";
import {
  AdminChangeError,
  assertAdminChangeAllowed,
} from "@/lib/orbit/admin-change-guard";

// The last-admin guard works because it locks every live admin row, so a second
// admin acting at the same moment waits and then sees the first one's committed
// change. The mocked unit tests only show the query shape; this runs two real
// transactions on two connections and checks that exactly one admin is left,
// and that the lock does not stall a sign-in.
// Off by default: set ADMIN_GUARD_PG_TEST=1 and DATABASE_URL to a scratch
// database with the migrations applied. DATABASE_URL must be set explicitly:
// lib/env.ts falls back to the developer's dev database when it is unset, and
// this test must never write there. It writes users with the "agpg-" id prefix
// and deletes them (and their sessions) afterwards. The guard locks every live
// admin of the instance, so the database must hold no other live admin.
const enabled =
  process.env.ADMIN_GUARD_PG_TEST === "1" && Boolean(process.env.DATABASE_URL);

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function liveAdminIds(): Promise<string[]> {
  const rows = await db
    .select({ id: user.id })
    .from(user)
    .where(
      and(
        like(user.id, "agpg-%"),
        eq(user.role, "admin"),
        eq(user.banned, false)
      )
    );
  return rows.map((r) => r.id).sort();
}

async function resetAdmins() {
  await db.delete(user).where(like(user.id, "agpg-%"));
  await db.insert(user).values(
    ["agpg-a", "agpg-b"].map((id) => ({
      id,
      email: `${id}@example.test`,
      name: id,
      role: "admin",
    }))
  );
}

describe.skipIf(!enabled)("the last-admin guard on a real Postgres", () => {
  beforeAll(async () => {
    const [foreign] = await db
      .select({ id: user.id })
      .from(user)
      .where(
        and(
          notLike(user.id, "agpg-%"),
          eq(user.role, "admin"),
          eq(user.banned, false)
        )
      )
      .limit(1);
    if (foreign) {
      throw new Error(
        "ADMIN_GUARD_PG_TEST needs a scratch database with no other live admin."
      );
    }
  });

  beforeEach(resetAdmins);

  afterAll(async () => {
    await db.delete(user).where(like(user.id, "agpg-%"));
    await dbClient.end();
  });

  it("two admins demoting each other leave exactly one admin", async () => {
    const lockTaken = deferred();
    const release = deferred();

    // A demotes B and holds its transaction open with the guard's lock taken.
    const first = db.transaction(async (tx) => {
      await assertAdminChangeAllowed(tx, {
        actorId: "agpg-a",
        change: "demote",
        targetId: "agpg-b",
      });
      await tx.update(user).set({ role: "user" }).where(eq(user.id, "agpg-b"));
      lockTaken.resolve();
      await release.promise;
    });
    await lockTaken.promise;

    // B demotes A on a second connection, while A's transaction is still open.
    let secondSettled = false;
    const second = db
      .transaction(async (tx) => {
        await assertAdminChangeAllowed(tx, {
          actorId: "agpg-b",
          change: "demote",
          targetId: "agpg-a",
        });
        await tx
          .update(user)
          .set({ role: "user" })
          .where(eq(user.id, "agpg-a"));
      })
      .then(
        () => null,
        (error: unknown) => error
      )
      .finally(() => {
        secondSettled = true;
      });

    // It must wait for the lock, not read the old state and carry on.
    await pause(300);
    expect(secondSettled).toBe(false);

    release.resolve();
    await first;
    const refusal = await second;

    expect(refusal).toBeInstanceOf(AdminChangeError);
    expect((refusal as AdminChangeError).message).toMatch(
      /admin access ended/u
    );
    expect(await liveAdminIds()).toEqual(["agpg-a"]);
  });

  it("the last admin cannot be demoted even when asked twice at once", async () => {
    // B is not an admin any more: A is the only live admin.
    await db.update(user).set({ role: "user" }).where(eq(user.id, "agpg-b"));

    const attempts = await Promise.all(
      [1, 2].map(() =>
        db
          .transaction(async (tx) => {
            await assertAdminChangeAllowed(tx, {
              actorId: "agpg-a",
              change: "demote",
              targetId: "agpg-a",
            });
            await tx
              .update(user)
              .set({ role: "user" })
              .where(eq(user.id, "agpg-a"));
          })
          .then(
            () => null,
            (error: unknown) => error
          )
      )
    );

    expect(attempts.every((e) => e instanceof AdminChangeError)).toBe(true);
    expect(await liveAdminIds()).toEqual(["agpg-a"]);
  });

  it("holding the guard's lock does not block an admin's sign-in (a session insert)", async () => {
    const lockTaken = deferred();
    const release = deferred();
    const holder = db.transaction(async (tx) => {
      await assertAdminChangeAllowed(tx, {
        actorId: "agpg-a",
        change: "demote",
        targetId: "agpg-b",
      });
      lockTaken.resolve();
      await release.promise;
    });
    await lockTaken.promise;

    // The insert takes FOR KEY SHARE on the user row, which FOR UPDATE would
    // block until the holder commits and FOR NO KEY UPDATE does not.
    const insert = db
      .insert(session)
      .values({
        id: "agpg-session",
        userId: "agpg-a",
        token: "agpg-token",
        expiresAt: new Date(Date.now() + 60_000),
      })
      .then(() => "inserted");
    const outcome = await Promise.race([
      insert,
      pause(2000).then(() => "blocked"),
    ]);

    release.resolve();
    await holder;
    await insert;
    expect(outcome).toBe("inserted");
  });
});
