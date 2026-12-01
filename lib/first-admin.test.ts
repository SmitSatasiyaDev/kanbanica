import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const executed: unknown[] = [];
const wheres: unknown[] = [];
let returningQueue: unknown[][] = [];

const tx = {
  execute: (arg: unknown) => {
    calls.push("execute");
    executed.push(arg);
    return Promise.resolve([]);
  },
  update: () => {
    calls.push("update");
    return {
      set: () => ({
        where: (condition: unknown) => {
          wheres.push(condition);
          return {
            returning: () => Promise.resolve(returningQueue.shift() ?? []),
          };
        },
      }),
    };
  },
};

vi.mock("@/lib/db", () => ({
  db: {
    transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
  },
}));

const audit = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => audit(...args) }));

import {
  FIRST_ADMIN_LOCK_NAME,
  lockFirstAdminBootstrap,
  promoteFirstUserIfAlone,
} from "./first-admin";

const dialect = new PgDialect();

beforeEach(() => {
  calls.length = 0;
  executed.length = 0;
  wheres.length = 0;
  returningQueue = [];
  audit.mockReset();
});

describe("lockFirstAdminBootstrap", () => {
  it("takes the advisory xact lock", async () => {
    await lockFirstAdminBootstrap(tx as never);

    expect(executed).toHaveLength(1);
    const { sql, params } = dialect.sqlToQuery(executed[0] as never);
    expect(sql).toContain("pg_advisory_xact_lock(hashtext(");
    expect(params).toEqual([FIRST_ADMIN_LOCK_NAME]);
    expect(FIRST_ADMIN_LOCK_NAME).toBe("kanbanica:first-admin");
  });
});

describe("promoteFirstUserIfAlone", () => {
  const u = { id: "u1", email: "a@example.com" };

  it("locks before it updates", async () => {
    returningQueue = [[{ id: "u1" }]];
    await promoteFirstUserIfAlone(u);
    expect(calls).toEqual(["execute", "update"]);
  });

  it("only promotes the given user while they are the sole user", async () => {
    returningQueue = [[{ id: "u1" }]];
    await promoteFirstUserIfAlone(u);

    expect(wheres).toHaveLength(1);
    const { sql, params } = dialect.sqlToQuery(wheres[0] as never);
    expect(sql).toContain('"user"."id" = $1');
    expect(params).toEqual(["u1"]);
    expect(sql).toContain('(select count(*) from "user") = 1');
    expect(sql).toContain(
      '("user"."id" = $1 and (select count(*) from "user") = 1)'
    );
  });

  it("returns true and audits when the row is updated", async () => {
    returningQueue = [[{ id: "u1" }]];
    await expect(promoteFirstUserIfAlone(u)).resolves.toBe(true);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit.mock.calls[0][0]).toMatchObject({
      action: "user.first_admin_promoted",
      actorEmail: "a@example.com",
      actorId: "u1",
      entityId: "u1",
      entityType: "user",
    });
  });

  it("returns false and does not audit when other users exist", async () => {
    returningQueue = [[]];
    await expect(promoteFirstUserIfAlone(u)).resolves.toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });
});
