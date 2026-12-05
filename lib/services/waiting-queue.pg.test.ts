import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agent,
  list,
  listStatus,
  space,
  tag,
  task,
  taskAssignee,
  taskTag,
  user,
  workspace,
  workspaceMember,
} from "@/db/schema";
import { db, dbClient } from "@/lib/db";
import type { Actor } from "@/lib/services/actor";
import { readCursor } from "@/lib/services/cursor";
import {
  countWaitingOnMe,
  listWaitingOnMe,
} from "@/lib/services/waiting-queue";

// The queue is decided by SQL, which the mocked tests can only read. This runs
// it on a real Postgres with the migrations applied. Off by default: set
// WAITING_QUEUE_PG_TEST=1 and DATABASE_URL to a scratch database. It writes
// rows under the "wqpg-" id prefix and deletes them afterwards.
const enabled =
  process.env.WAITING_QUEUE_PG_TEST === "1" &&
  Boolean(process.env.DATABASE_URL);

const BASE = Date.parse("2026-12-05T10:00:00.123Z");
const at = (secs: number) => new Date(BASE + secs * 1000);

const mcp: Actor = {
  userId: "wqpg-u1",
  name: "Rohit",
  email: "wqpg-u1@x.io",
  source: "mcp",
  tokenId: "tok",
  scope: "write",
  workspaceId: null,
};

const USERS = ["wqpg-u1", "wqpg-u2"];

async function cleanup() {
  await db.delete(workspace).where(eq(workspace.id, "wqpg-ws"));
  await db.delete(user).where(inArray(user.id, USERS));
}

describe.skipIf(!enabled)("waiting queue on a real Postgres", () => {
  afterAll(async () => {
    await cleanup();
    await dbClient.end();
  });

  it("answers the seeded scenario", async () => {
    await cleanup();
    await db.insert(user).values([
      { id: "wqpg-u1", email: "wqpg-u1@x.io", name: "Rohit" },
      { id: "wqpg-u2", email: "wqpg-u2@x.io", name: "Una" },
    ]);
    await db.insert(workspace).values({
      id: "wqpg-ws",
      name: "WS",
      slug: "wqpg-ws",
      createdBy: "wqpg-u1",
    });
    await db.insert(workspaceMember).values([
      {
        id: "wqpg-m1",
        workspaceId: "wqpg-ws",
        userId: "wqpg-u1",
        role: "MEMBER",
        status: "ACTIVE",
      },
      {
        id: "wqpg-m2",
        workspaceId: "wqpg-ws",
        userId: "wqpg-u2",
        role: "MEMBER",
        status: "ACTIVE",
      },
    ]);
    await db.insert(space).values({
      id: "wqpg-sp",
      workspaceId: "wqpg-ws",
      name: "Alpha",
      createdBy: "wqpg-u1",
      isPrivate: false,
    });
    await db.insert(list).values([
      {
        id: "wqpg-l1",
        spaceId: "wqpg-sp",
        name: "Board",
        createdBy: "wqpg-u1",
      },
      {
        id: "wqpg-l2",
        spaceId: "wqpg-sp",
        name: "Old",
        createdBy: "wqpg-u1",
        isArchived: true,
      },
    ]);
    await db.insert(listStatus).values([
      {
        id: "wqpg-todo",
        listId: "wqpg-l1",
        name: "Todo",
        color: "#111",
        type: "OPEN",
        role: "todo",
      },
      {
        id: "wqpg-wait",
        listId: "wqpg-l1",
        name: "Waiting on You",
        color: "#f59e0b",
        type: "ACTIVE",
        role: "waiting_on_owner",
      },
      {
        id: "wqpg-wait2",
        listId: "wqpg-l2",
        name: "Waiting on You",
        color: "#f59e0b",
        type: "ACTIVE",
        role: "waiting_on_owner",
      },
    ]);
    await db.insert(agent).values([
      {
        id: "wqpg-ag1",
        workspaceId: "wqpg-ws",
        ownerUserId: "wqpg-u1",
        name: "Bot",
      },
      {
        id: "wqpg-ag2",
        workspaceId: "wqpg-ws",
        ownerUserId: "wqpg-u2",
        name: "Their bot",
      },
    ]);

    const mk = (
      id: string,
      seq: number,
      over: Record<string, unknown> = {}
    ) => ({
      id: `wqpg-${id}`,
      seqNumber: seq,
      workspaceId: "wqpg-ws",
      spaceId: "wqpg-sp",
      listId: "wqpg-l1",
      statusId: "wqpg-wait",
      title: `Task ${id}`,
      reporterId: "wqpg-u1",
      updatedAt: at(-3600),
      ...over,
    });
    await db.insert(task).values([
      mk("A", 1, { updatedAt: at(-100) }), // assigned, no move row
      mk("B", 2), // agent move, noise around it
      mk("C", 3), // agent move, then the owner's own move: out
      mk("D", 4), // someone else's agent: out
      mk("E", 5, { deletedAt: at(0) }), // trashed: out
      mk("F", 6, { isArchived: true }), // archived: out
      mk("G", 7, { listId: "wqpg-l2", statusId: "wqpg-wait2" }), // archived list: out
      mk("H", 8, { statusId: "wqpg-todo" }), // wrong status: out
      mk("I", 9), // personal token move, no session
      mk("K", 10), // deleted agent
      mk("L", 11), // same instant as K, id breaks the tie
      mk("M", 12), // agent move, then a list move: out
      mk("N", 13, { updatedAt: at(-90) }), // assigned, agent move, then a list move
      mk("O", 14), // agent move, list move out and back: out
      mk("P", 15), // agent move, list round trip, then a new agent move: in
    ]);
    const mine = (id: string) => ({ taskId: `wqpg-${id}`, userId: "wqpg-u1" });
    await db
      .insert(taskAssignee)
      .values(["A", "E", "F", "G", "H", "N"].map(mine));

    const log = (
      id: string,
      taskId: string,
      userId: string,
      secs: number,
      eventType: string,
      meta: Record<string, unknown>,
      agentId: string | null = null
    ) => ({
      id: `wqpg-${id}`,
      taskId: `wqpg-${taskId}`,
      userId: `wqpg-${userId}`,
      agentId: agentId && `wqpg-${agentId}`,
      eventType,
      meta,
      createdAt: at(secs),
    });
    const into = (
      id: string,
      taskId: string,
      userId: string,
      secs: number,
      meta: Record<string, unknown> = {},
      agentId: string | null = null
    ) =>
      log(
        id,
        taskId,
        userId,
        secs,
        "status_changed",
        { to: "wqpg-wait", ...meta },
        agentId
      );
    const moved = (id: string, taskId: string, secs: number) =>
      log(id, taskId, "u1", secs, "task_moved", {
        fromListId: "x",
        toListId: "y",
      });

    await db.insert(activityLog).values([
      // B: an old agent move into the status, then out by the owner and in by
      // an agent again; a later move to another status is noise.
      into("a1", "B", "u1", -600, { source: "mcp" }, "ag1"),
      log("a2", "B", "u1", -500, "status_changed", { to: "wqpg-todo" }),
      into("a3", "B", "u1", -400, { source: "mcp" }, "ag1"),
      log("a4", "B", "u1", -300, "status_changed", { to: "wqpg-todo" }),
      // C
      into("c1", "C", "u1", -600, { source: "mcp" }, "ag1"),
      into("c2", "C", "u1", -200),
      // D
      into("d1", "D", "u2", -300, { source: "mcp" }, "ag2"),
      // I
      into("i1", "I", "u1", -250, { source: "mcp" }),
      // K and L
      into("k1", "K", "u1", -150, { source: "mcp" }, "ag-gone"),
      into("k2", "L", "u1", -150, { source: "mcp" }, "ag1"),
      // a non-status event of A is not a move
      log("x1", "A", "u1", -50, "title_changed", { to: "wqpg-wait" }),
      // M: moved to another list after the agent's move
      into("m1", "M", "u1", -300, { source: "mcp" }, "ag1"),
      moved("m2", "M", -200),
      // N: the same, but assigned
      into("n1", "N", "u1", -300, { source: "mcp" }, "ag1"),
      moved("n2", "N", -200),
      // O: out and back; the old status_changed row must not come back
      into("o1", "O", "u1", -600, { source: "mcp" }, "ag1"),
      moved("o2", "O", -500),
      moved("o3", "O", -400),
      // P: out and back, then the agent moves it in again
      into("p1", "P", "u1", -600, { source: "mcp" }, "ag1"),
      moved("p2", "P", -500),
      moved("p3", "P", -400),
      into("p4", "P", "u1", -50, { source: "mcp" }, "ag1"),
    ]);
    await db.insert(tag).values({
      id: "wqpg-g1",
      workspaceId: "wqpg-ws",
      name: "area:ui",
      color: "#fff",
    });
    await db.insert(taskTag).values({ taskId: "wqpg-B", tagId: "wqpg-g1" });

    const res = await listWaitingOnMe(mcp, { limit: null });
    if (!("tasks" in res)) {
      throw new Error(JSON.stringify(res));
    }
    const view = res.tasks.map((t) => [
      t.id,
      t.waiting.since,
      t.waiting.assignedToMe,
      t.waiting.movedBy?.id ?? null,
    ]);
    // Oldest wait first.
    expect(view).toEqual([
      ["wqpg-B", at(-400).toISOString(), false, "wqpg-ag1"],
      ["wqpg-I", at(-250).toISOString(), false, "wqpg-u1"],
      ["wqpg-K", at(-150).toISOString(), false, "wqpg-ag-gone"],
      ["wqpg-L", at(-150).toISOString(), false, "wqpg-ag1"],
      ["wqpg-A", at(-100).toISOString(), true, null],
      // N: assigned; the list move ended the agent attribution.
      ["wqpg-N", at(-90).toISOString(), true, null],
      ["wqpg-P", at(-50).toISOString(), false, "wqpg-ag1"],
    ]);

    expect(res.tasks[0].tags).toEqual([
      { id: "wqpg-g1", name: "area:ui", color: "#fff" },
    ]);
    expect(
      res.tasks.find((t) => t.id === "wqpg-K")?.waiting.movedBy?.name
    ).toBe("Deleted agent");
    expect(res.tasks.find((t) => t.id === "wqpg-I")?.waiting.movedBy).toEqual({
      type: "human",
      id: "wqpg-u1",
      name: "Rohit",
    });
    expect(res.tasks[0].status).toEqual({
      id: "wqpg-wait",
      name: "Waiting on You",
      color: "#f59e0b",
      type: "ACTIVE",
      role: "waiting_on_owner",
    });

    // The count is the same set.
    expect(await countWaitingOnMe(mcp)).toBe(7);
    expect(await countWaitingOnMe(mcp, { workspaceId: "wqpg-ws" })).toBe(7);
    expect(await countWaitingOnMe(mcp, { workspaceId: "wqpg-nope" })).toBe(0);

    // Paging over the real order.
    const page = async (cursor?: string) => {
      const p = await listWaitingOnMe(mcp, { limit: 3, cursor });
      if (!("tasks" in p)) {
        throw new Error("page");
      }
      return p;
    };
    const p1 = await page();
    const p2 = await page(p1.nextCursor as string);
    const p3 = await page(p2.nextCursor as string);
    expect(readCursor("waiting", p1.nextCursor as string)).not.toBeNull();
    expect(p3.nextCursor).toBeNull();
    expect([...p1.tasks, ...p2.tasks, ...p3.tasks].map((t) => t.id)).toEqual(
      res.tasks.map((t) => t.id)
    );

    // A named agent sees the queue through its grant, and nothing without one.
    const granted: Actor = {
      ...mcp,
      agent: {
        id: "wqpg-ag1",
        name: "Bot",
        image: null,
        workspaceId: "wqpg-ws",
        grants: { "wqpg-sp": "view" },
      },
    };
    expect(await countWaitingOnMe(granted)).toBe(7);
    expect(
      await countWaitingOnMe({
        ...granted,
        agent: { ...granted.agent!, grants: {} },
      })
    ).toBe(0);

    // The other person gets only the task their own agent moved.
    const u2: Actor = {
      ...mcp,
      userId: "wqpg-u2",
      name: "Una",
      email: "wqpg-u2@x.io",
    };
    const r2 = await listWaitingOnMe(u2, { limit: null });
    if (!("tasks" in r2)) {
      throw new Error("r2");
    }
    expect(r2.tasks.map((t) => t.id)).toEqual(["wqpg-D"]);
  });
});
