import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { task } from "@/db/schema";
import {
  findExpiredTrashedTaskIds,
  purgeTasks,
  purgeTrashedTask,
  restoreTasks,
  softDeleteTasks,
} from "@/lib/trash";

const { selectMock, transactionMock, storageDeleteMock, auditMock, events } =
  vi.hoisted(() => ({
    auditMock: vi.fn(),
    selectMock: vi.fn(),
    transactionMock: vi.fn(),
    storageDeleteMock: vi.fn(),
    events: [] as string[],
  }));

vi.mock("@/lib/db", () => ({
  db: { select: selectMock, transaction: transactionMock },
}));
vi.mock("@/lib/storage", () => ({ storage: { delete: storageDeleteMock } }));
vi.mock("@/lib/audit", () => ({ audit: auditMock }));

interface Chain extends PromiseLike<unknown[]> {
  for: (mode: string, cfg?: unknown) => Chain;
  from: () => Chain;
  limit: () => Chain;
  orderBy: () => Chain;
  where: (cond?: unknown) => Chain;
}

// Thenable stand-in for a Drizzle query builder. `onWhere` / `onFor` let a test
// inspect the condition and lock mode a query was built with.
function chain(
  result: unknown[],
  hooks: {
    onFor?: (m: string, c?: unknown) => void;
    onWhere?: (c: unknown) => void;
  } = {}
): Chain {
  const c: Chain = {
    from: () => c,
    where: (cond) => {
      hooks.onWhere?.(cond);
      return c;
    },
    orderBy: () => c,
    limit: () => c,
    for: (mode, cfg) => {
      hooks.onFor?.(mode, cfg);
      return c;
    },
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's thenable query builder
    then: (ok, err) => Promise.resolve(result).then(ok, err),
  };
  return c;
}

beforeEach(() => {
  selectMock.mockReset();
  transactionMock.mockReset();
  storageDeleteMock.mockReset();
  auditMock.mockReset();
  events.length = 0;
});

describe("softDeleteTasks", () => {
  it("does nothing for an empty id list", async () => {
    expect(await softDeleteTasks([], "u1")).toEqual({
      parentIds: [],
      subtaskIds: [],
    });
    expect(transactionMock).not.toHaveBeenCalled();
  });

  it("flags the task and tags its subtasks with the parent id, never hard-deleting", async () => {
    const sets: Record<string, unknown>[] = [];
    transactionMock.mockImplementation(
      async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          update: (table: unknown) => {
            expect(table).toBe(task);
            return {
              set: (values: Record<string, unknown>) => {
                sets.push(values);
                return {
                  where: () => ({
                    returning: () => Promise.resolve([{ id: "p1" }]),
                    // biome-ignore lint/suspicious/noThenProperty: thenable for awaiting without returning()
                    then: (ok: (v: unknown) => unknown) =>
                      Promise.resolve(undefined).then(ok),
                  }),
                };
              },
            };
          },
          select: () => chain([{ id: "s1", parentTaskId: "p1" }]),
          delete: () => {
            throw new Error("soft delete must never hard-delete");
          },
        };
        return await cb(tx);
      }
    );

    const res = await softDeleteTasks(["p1"], "admin1");

    expect(res).toEqual({ parentIds: ["p1"], subtaskIds: ["s1"] });
    expect(sets[0]).toMatchObject({
      deletedBy: "admin1",
      isPinnedToList: false,
    });
    expect(sets[0].deletedAt).toBeInstanceOf(Date);
    expect(sets[1]).toMatchObject({
      deletedBy: "admin1",
      deletedWithParentId: "p1",
    });
  });
});

// ─── Restore ─────────────────────────────────────────────────────────────────

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

// A scripted transaction for restoreTasks: `execute` is the ref-clearing
// statement (it answers `cleared`), `update` is the restore itself.
// `transaction` is the savepoint: it runs the callback on the same scripted tx
// and records how many savepoints were opened. `attempts` scripts each attempt
// (the nth call of `execute`); an attempt with `failWith` makes the restore
// update throw, as a unique violation on the ref index would.
function restoreTx(script: {
  attempts?: {
    cleared?: { id: string; ref: string }[];
    failWith?: unknown;
  }[];
  cleared?: { id: string; ref: string }[];
  restored?: string[];
  // What each batch of the restore update returns, in call order; falls back
  // to `restored` for every call.
  restoredBatches?: string[][];
}) {
  const calls: string[] = [];
  const executed: unknown[] = [];
  const wheres: unknown[] = [];
  let returningCalls = 0;
  let attempt = -1;
  const tx = {
    transaction: (fn: (sp: unknown) => unknown) => {
      calls.push("savepoint");
      return Promise.resolve().then(() => fn(tx));
    },
    execute: (query: unknown) => {
      calls.push("execute");
      executed.push(query);
      attempt += 1;
      const scripted = script.attempts?.[attempt];
      return Promise.resolve(scripted?.cleared ?? script.cleared ?? []);
    },
    update: (table: unknown) => {
      expect(table).toBe(task);
      return {
        set: () => ({
          where: (cond: unknown) => {
            calls.push("update");
            wheres.push(cond);
            const failWith = script.attempts?.[attempt]?.failWith;
            return {
              returning: () => {
                const ids =
                  script.restoredBatches?.[returningCalls] ??
                  script.restored ??
                  [];
                returningCalls += 1;
                return failWith === undefined
                  ? Promise.resolve(ids.map((id) => ({ id })))
                  : Promise.reject(failWith);
              },
              // biome-ignore lint/suspicious/noThenProperty: thenable for awaiting without returning()
              then: (ok: (v: unknown) => unknown) =>
                Promise.resolve(undefined).then(ok),
            };
          },
        }),
      };
    },
  };
  return { tx, calls, executed, wheres };
}

describe("restoreTasks", () => {
  it("restore clears a ref that a live task holds", async () => {
    const { tx, calls, executed } = restoreTx({
      cleared: [{ id: "t1", ref: "R-1" }],
      restored: ["t1", "t2"],
    });

    const res = await restoreTasks(tx as never, ["t1", "t2"]);

    expect(res).toEqual({
      restored: ["t1", "t2"],
      clearedRefs: [{ id: "t1", ref: "R-1" }],
    });
    // The ref is cleared first, while the rows are still in the Trash.
    expect(calls).toEqual(["savepoint", "execute", "update", "update"]);
    const q = render(executed[0]);
    // A live task holding the same ref in the same list is a clash.
    expect(q.sql).toContain("o.list_id = t.list_id");
    expect(q.sql).toContain("o.external_ref = t.external_ref");
    expect(q.sql).toContain("o.deleted_at IS NULL");
    expect(q.sql).toContain("SET external_ref = NULL");
    expect(q.sql).toContain("RETURNING clash.id, clash.ref");
    // The ids are bound once, as one JSON text parameter that the statement
    // unpacks (a postgres-js array would not bind as an array inside a raw
    // `sql` template, and the list is used four times).
    expect(q.params).toEqual([JSON.stringify(["t1", "t2"])]);
    expect(q.sql).toContain("jsonb_array_elements_text($1::jsonb)");
  });

  it("a large selection still binds one parameter", async () => {
    const ids = Array.from({ length: 20_000 }, (_, i) => `task-${i}`);
    const { tx, executed } = restoreTx({ restored: [] });

    await restoreTasks(tx as never, ids);

    // Four uses of a 20,000-id list would be 80,000 parameters, over
    // Postgres's limit of 65,535.
    expect(render(executed[0]).params).toHaveLength(1);
  });

  it("a restore of any size runs its updates in batches of 5000 ids", async () => {
    const ids = Array.from({ length: 12_000 }, (_, i) => `task-${i}`);
    const { tx, calls, wheres } = restoreTx({
      restoredBatches: [
        ids.slice(0, 5000),
        ids.slice(5000, 10_000),
        ids.slice(10_000),
      ],
    });

    const res = await restoreTasks(tx as never, ids);

    expect(res.restored).toEqual(ids);
    // Three batches restore the ids, three more bring back their subtasks.
    expect(calls.filter((c) => c === "update")).toHaveLength(6);
    expect(calls.filter((c) => c === "savepoint")).toHaveLength(1);
    const rendered = wheres.map(render);
    expect(rendered.map((q) => q.params.length)).toEqual([
      5000, 5000, 2000, 5000, 5000, 2000,
    ]);
    // The first three select by task id, the last three by parent id.
    for (const [i, q] of rendered.entries()) {
      expect(q.sql).toContain(
        i < 3 ? '"task"."id" in' : '"task"."deleted_with_parent_id" in'
      );
    }
    // Every id is restored exactly once, in order.
    expect(rendered.slice(0, 3).flatMap((q) => q.params)).toEqual(ids);
  });

  it("two restored tasks with one ref keep it on the smaller id", async () => {
    const { tx, executed } = restoreTx({
      cleared: [{ id: "t9", ref: "R-1" }],
      restored: ["t1", "t9"],
    });

    const res = await restoreTasks(tx as never, ["t1", "t9"]);

    expect(res.clearedRefs).toEqual([{ id: "t9", ref: "R-1" }]);
    // A trashed task counts as a rival only when it is restored in this call
    // and has the smaller id, so exactly one of the pair keeps the ref.
    const q = render(executed[0]);
    expect(q.sql).toContain("o.id < t.id");
    expect(q.sql).toContain("o.id <> t.id");
  });

  it("restore without clashes clears nothing", async () => {
    const { tx } = restoreTx({ cleared: [], restored: ["t1"] });

    const res = await restoreTasks(tx as never, ["t1"]);

    expect(res).toEqual({ restored: ["t1"], clearedRefs: [] });
  });

  it("restores subtasks that were trashed with their parent", async () => {
    const { tx, calls } = restoreTx({ restored: ["p1"] });
    await restoreTasks(tx as never, ["p1"]);
    expect(calls.filter((c) => c === "update")).toHaveLength(2);
  });

  it("does nothing for an empty id list", async () => {
    const { tx, calls } = restoreTx({});
    expect(await restoreTasks(tx as never, [])).toEqual({
      restored: [],
      clearedRefs: [],
    });
    expect(calls).toEqual([]);
  });

  it("does not touch subtasks when nothing was restored", async () => {
    const { tx, calls } = restoreTx({ restored: [] });
    expect(await restoreTasks(tx as never, ["gone"])).toEqual({
      restored: [],
      clearedRefs: [],
    });
    expect(calls).toEqual(["savepoint", "execute", "update"]);
  });

  // A create can take a ref between the clearing step and the restore update.
  const refRace = Object.assign(new Error("duplicate key"), {
    code: "23505",
    constraint: "task_list_external_ref_unique",
  });

  it("a ref taken between the clear and the restore is cleared on a second attempt", async () => {
    const { tx, calls } = restoreTx({
      attempts: [
        { cleared: [], failWith: refRace },
        { cleared: [{ id: "t1", ref: "R-1" }] },
      ],
      restored: ["t1"],
    });

    const res = await restoreTasks(tx as never, ["t1"]);

    // The first attempt's savepoint is undone; the second one sees the new holder.
    expect(calls).toEqual([
      "savepoint",
      "execute",
      "update",
      "savepoint",
      "execute",
      "update",
      "update",
    ]);
    expect(res).toEqual({
      restored: ["t1"],
      clearedRefs: [{ id: "t1", ref: "R-1" }],
    });
  });

  it("wraps the unique violation the way drizzle does (cause)", async () => {
    const wrapped = Object.assign(new Error("Failed query"), {
      cause: refRace,
    });
    const { tx } = restoreTx({
      attempts: [{ failWith: wrapped }, {}],
      restored: ["t1"],
    });
    await expect(restoreTasks(tx as never, ["t1"])).resolves.toEqual({
      restored: ["t1"],
      clearedRefs: [],
    });
  });

  it("retries only once: a second ref conflict is thrown", async () => {
    const { tx, calls } = restoreTx({
      attempts: [{ failWith: refRace }, { failWith: refRace }],
    });

    await expect(restoreTasks(tx as never, ["t1"])).rejects.toBe(refRace);

    expect(calls.filter((c) => c === "savepoint")).toHaveLength(2);
  });

  it("does not retry on any other error", async () => {
    const other = Object.assign(new Error("deadlock"), { code: "40P01" });
    const otherUnique = Object.assign(new Error("dup"), {
      code: "23505",
      constraint: "task_pkey",
    });
    for (const failWith of [other, otherUnique]) {
      const { tx, calls } = restoreTx({ attempts: [{ failWith }] });
      await expect(restoreTasks(tx as never, ["t1"])).rejects.toBe(failWith);
      expect(calls.filter((c) => c === "savepoint")).toHaveLength(1);
    }
  });
});

// ─── Permanent delete ────────────────────────────────────────────────────────

interface TxScript {
  children?: { id: string }[];
  files?: { fileUrl: string }[];
  root: Record<string, unknown> | null;
}

// Runs the purge transaction callback against a scripted tx. Selects are served
// in order: (1) root row, (2) trashed subtasks, (3) attachments. Rolls back (drops
// recorded deletes) if the callback throws, like a real transaction.
function scriptTx(script: TxScript) {
  const deletedIds: string[][] = [];
  const forModes: { cfg: unknown; mode: string }[] = [];
  const wheres: unknown[] = [];
  transactionMock.mockImplementationOnce(
    async (cb: (tx: unknown) => Promise<unknown>) => {
      const batches: unknown[][] = [
        script.root ? [script.root] : [],
        script.children ?? [],
        script.files ?? [],
      ];
      let i = 0;
      const pending: string[][] = [];
      const tx = {
        select: () =>
          chain(batches[i++] ?? [], {
            onFor: (mode, cfg) => forModes.push({ mode, cfg }),
            onWhere: (c) => wheres.push(c),
          }),
        delete: (table: unknown) => {
          expect(table).toBe(task);
          return {
            where: () => {
              events.push("rows");
              pending.push(["deleted"]);
              return Promise.resolve(undefined);
            },
          };
        },
      };
      const out = await cb(tx);
      deletedIds.push(...pending);
      return out;
    }
  );
  return { deletedIds, forModes, wheres };
}

const ROOT = {
  id: "p1",
  title: "Old task",
  workspaceId: "w1",
  deletedAt: new Date("2026-08-01T00:00:00Z"),
  deletedBy: "u9",
};

describe("purgeTrashedTask", () => {
  it("skips (and touches nothing) when the task is no longer in the Trash — e.g. it was restored", async () => {
    const t = scriptTx({ root: null });
    const out = await purgeTrashedTask("p1", {
      reason: "retention",
      cutoff: new Date(),
    });
    expect(out).toEqual({ rootId: "p1", status: "skipped" });
    expect(storageDeleteMock).not.toHaveBeenCalled();
    expect(t.deletedIds).toEqual([]);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("is idempotent: a second purge of the same task is a no-op", async () => {
    scriptTx({ root: ROOT });
    expect((await purgeTrashedTask("p1", { reason: "manual" })).status).toBe(
      "purged"
    );
    scriptTx({ root: null }); // row is gone now
    expect((await purgeTrashedTask("p1", { reason: "manual" })).status).toBe(
      "skipped"
    );
    expect(auditMock).toHaveBeenCalledTimes(1);
  });

  it("locks rows FOR UPDATE SKIP LOCKED so concurrent restore / manual purge never double-process", async () => {
    const t = scriptTx({ root: ROOT, children: [{ id: "s1" }] });
    await purgeTrashedTask("p1", { reason: "retention", cutoff: new Date() });
    expect(t.forModes).toHaveLength(2); // root + subtasks
    for (const f of t.forModes) {
      expect(f).toEqual({ mode: "update", cfg: { skipLocked: true } });
    }
  });

  it("deletes storage files for the task AND its trashed subtasks BEFORE the rows, and purges subtasks with it", async () => {
    scriptTx({
      root: ROOT,
      children: [{ id: "s1" }],
      files: [{ fileUrl: "attachments/a" }, { fileUrl: "attachments/sub-b" }],
    });
    storageDeleteMock.mockImplementation(async (key: string) => {
      events.push(`file:${key}`);
    });

    const out = await purgeTrashedTask("p1", {
      reason: "retention",
      cutoff: new Date(),
    });

    expect(out).toEqual({ rootId: "p1", status: "purged", ids: ["p1", "s1"] });
    expect(events.at(-1)).toBe("rows");
    expect(events.slice(0, 2).sort()).toEqual([
      "file:attachments/a",
      "file:attachments/sub-b",
    ]);
  });

  it("keeps the task in the Trash when a storage delete fails (nothing removed, no audit)", async () => {
    const t = scriptTx({ root: ROOT, files: [{ fileUrl: "attachments/a" }] });
    storageDeleteMock.mockRejectedValue(new Error("S3 down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const out = await purgeTrashedTask("p1", {
      reason: "retention",
      cutoff: new Date(),
    });

    expect(out.status).toBe("failed");
    expect(events).not.toContain("rows");
    expect(t.deletedIds).toEqual([]);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("treats an already-missing file (NotFound) as cleaned up and still purges", async () => {
    scriptTx({ root: ROOT, files: [{ fileUrl: "attachments/gone" }] });
    storageDeleteMock.mockRejectedValue(
      Object.assign(new Error("nf"), { code: "NotFound" })
    );
    expect(
      (
        await purgeTrashedTask("p1", {
          reason: "retention",
          cutoff: new Date(),
        })
      ).status
    ).toBe("purged");
    expect(events).toContain("rows");
  });

  it("writes a trash.auto_purged audit entry for the retention purge", async () => {
    scriptTx({
      root: ROOT,
      children: [{ id: "s1" }],
      files: [{ fileUrl: "a" }],
    });
    await purgeTrashedTask("p1", { reason: "retention", cutoff: new Date() });
    expect(auditMock).toHaveBeenCalledTimes(1);
    const arg = auditMock.mock.calls[0][0];
    expect(arg).toMatchObject({
      action: "trash.auto_purged",
      entityType: "TASK",
      entityId: "p1",
      actorId: null,
    });
    expect(arg.description).toContain("Old task");
    expect(arg.metadata).toMatchObject({
      workspaceId: "w1",
      taskId: "p1",
      title: "Old task",
      reason: "retention_30_days",
      deletedAt: "2026-08-01T00:00:00.000Z",
      subtaskIds: ["s1"],
      attachmentsDeleted: 1,
    });
    expect(typeof arg.metadata.purgedAt).toBe("string");
  });

  it("writes a trash.purged audit entry attributed to the admin for a manual Delete forever", async () => {
    scriptTx({ root: ROOT });
    await purgeTrashedTask("p1", {
      reason: "manual",
      actor: { id: "admin1", email: "a@b.c" },
    });
    expect(auditMock.mock.calls[0][0]).toMatchObject({
      action: "trash.purged",
      actorId: "admin1",
      actorEmail: "a@b.c",
    });
    expect(auditMock.mock.calls[0][0].metadata.reason).toBe("manual");
  });
});

describe("purgeTasks", () => {
  it("one failed task does not stop the others", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    scriptTx({ root: { ...ROOT, id: "a" }, files: [{ fileUrl: "fa" }] });
    scriptTx({ root: { ...ROOT, id: "b" } });
    scriptTx({ root: { ...ROOT, id: "c" } });
    storageDeleteMock.mockImplementation(async (key: string) => {
      if (key === "fa") {
        throw new Error("boom");
      }
    });

    const res = await purgeTasks(["a", "b", "c"], { reason: "manual" });

    expect(res.failed).toEqual(["a"]);
    expect(res.purged.sort()).toEqual(["b", "c"]);
  });

  it("counts skipped tasks (already gone / restored / locked by another worker)", async () => {
    scriptTx({ root: null });
    const res = await purgeTasks(["x"], { reason: "manual" });
    expect(res).toEqual({ purged: [], failed: [], skipped: 1 });
  });
});

describe("findExpiredTrashedTaskIds (retention selection)", () => {
  it("filters on deleted_at <= cutoff (never created/updated/archived)", async () => {
    let where: unknown;
    selectMock.mockImplementation(() =>
      chain([{ id: "t1" }], { onWhere: (c) => (where = c) })
    );
    const cutoff = new Date("2026-09-05T00:00:00Z");

    const ids = await findExpiredTrashedTaskIds({ cutoff, limit: 50 });

    expect(ids).toEqual(["t1"]);
    const { sql, params } = new PgDialect().sqlToQuery(where as never);
    expect(sql).toContain('"task"."deleted_at" is not null');
    expect(sql).toContain('"task"."deleted_at" <=');
    expect(sql).not.toMatch(/created_at|updated_at|archived_at/);
    expect(
      params.map((p) => (p instanceof Date ? p.toISOString() : p))
    ).toContain(cutoff.toISOString());
  });

  it("keyset-paginates by id after the previous batch", async () => {
    let where: unknown;
    selectMock.mockImplementation(() =>
      chain([], { onWhere: (c) => (where = c) })
    );
    await findExpiredTrashedTaskIds({
      cutoff: new Date(),
      afterId: "t9",
      limit: 10,
    });
    const { sql, params } = new PgDialect().sqlToQuery(where as never);
    expect(sql).toContain('"task"."id" >');
    expect(params).toContain("t9");
  });
});
