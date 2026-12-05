import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  list,
  listStatus,
  space,
  task,
  user,
  workspace,
  workspaceMember,
} from "@/db/schema";
import { db, dbClient } from "@/lib/db";
import { webActor } from "@/lib/services/actor";
import {
  epicIsVisibleSql,
  loadEpicProgress,
  loadEpicSummaries,
  noEpicSql,
  searchEpics,
} from "@/lib/services/epic-service";

// The epic readers are SQL the mocked tests can only read: a correlated
// EXISTS over an aliased task row, count(*) FILTER aggregates and a CASE
// ordering. This runs them on a real Postgres with the migrations applied.
// Off by default: set EPIC_PG_TEST=1 and DATABASE_URL to a scratch database.
// It writes rows under the "epg-" id prefix and deletes them afterwards.
const enabled =
  process.env.EPIC_PG_TEST === "1" && Boolean(process.env.DATABASE_URL);

// revalidatePath needs a Next request; the realtime refresh is not under test.
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: vi.fn(async () => undefined),
}));

async function cleanup() {
  await db.delete(workspace).where(eq(workspace.id, "epg-ws"));
  await db.delete(user).where(inArray(user.id, ["epg-u1", "epg-u2"]));
}

type Seed = {
  id: string;
  seq: number;
  spaceId: string;
  listId: string;
  statusId?: string;
  type?: "task" | "epic";
  epicId?: string;
  archived?: boolean;
  trashed?: boolean;
};

describe.skipIf(!enabled)("epic readers on a real Postgres", () => {
  afterAll(async () => {
    await cleanup();
    await dbClient.end();
  });

  it("applies visibility, filters, counts and ordering in SQL", async () => {
    await cleanup();
    await db.insert(user).values([
      { id: "epg-u1", email: "epg-u1@x.io", name: "Owner" },
      { id: "epg-u2", email: "epg-u2@x.io", name: "Member" },
    ]);
    await db.insert(workspace).values({
      id: "epg-ws",
      name: "WS",
      slug: "epg-ws",
      createdBy: "epg-u1",
    });
    await db.insert(workspaceMember).values([
      {
        id: "epg-m1",
        workspaceId: "epg-ws",
        userId: "epg-u1",
        role: "OWNER",
        status: "ACTIVE",
      },
      {
        id: "epg-m2",
        workspaceId: "epg-ws",
        userId: "epg-u2",
        role: "MEMBER",
        status: "ACTIVE",
      },
    ]);
    // The member opens the public project and not the private one.
    await db.insert(space).values([
      {
        id: "epg-sp-a",
        workspaceId: "epg-ws",
        name: "Public",
        createdBy: "epg-u1",
        isPrivate: false,
      },
      {
        id: "epg-sp-b",
        workspaceId: "epg-ws",
        name: "Private",
        createdBy: "epg-u1",
        isPrivate: true,
      },
    ]);
    await db.insert(list).values([
      { id: "epg-l-a", spaceId: "epg-sp-a", name: "A", createdBy: "epg-u1" },
      { id: "epg-l-b", spaceId: "epg-sp-b", name: "B", createdBy: "epg-u1" },
    ]);
    await db.insert(listStatus).values([
      {
        id: "epg-s-open",
        listId: "epg-l-a",
        name: "Todo",
        color: "#111111",
        type: "OPEN",
        orderIndex: 1000,
      },
      {
        id: "epg-s-active",
        listId: "epg-l-a",
        name: "Doing",
        color: "#222222",
        type: "ACTIVE",
        orderIndex: 2000,
      },
      {
        id: "epg-s-closed",
        listId: "epg-l-a",
        name: "Done",
        color: "#333333",
        type: "CLOSED",
        orderIndex: 3000,
      },
    ]);

    const A = { spaceId: "epg-sp-a", listId: "epg-l-a" };
    const B = { spaceId: "epg-sp-b", listId: "epg-l-b" };
    const rows: Seed[] = [
      // Epics: live and public, live and private, trashed, archived.
      { id: "epg-e1", seq: 1, type: "epic", ...A },
      { id: "epg-e2", seq: 2, type: "epic", ...B },
      { id: "epg-e3", seq: 3, type: "epic", trashed: true, ...A },
      { id: "epg-e4", seq: 4, type: "epic", archived: true, ...A },
      { id: "epg-plain", seq: 5, ...A },
      // Members of e1. Sequence numbers run against the status order.
      {
        id: "epg-m-open",
        seq: 15,
        epicId: "epg-e1",
        statusId: "epg-s-open",
        ...A,
      },
      {
        id: "epg-m-closed",
        seq: 11,
        epicId: "epg-e1",
        statusId: "epg-s-closed",
        ...A,
      },
      {
        id: "epg-m-active",
        seq: 13,
        epicId: "epg-e1",
        statusId: "epg-s-active",
        ...A,
      },
      { id: "epg-m-hidden", seq: 16, epicId: "epg-e1", ...B },
      { id: "epg-m-archived", seq: 17, epicId: "epg-e1", archived: true, ...A },
      { id: "epg-m-trashed", seq: 18, epicId: "epg-e1", trashed: true, ...A },
      // Pointers that read as no epic.
      { id: "epg-p-private", seq: 20, epicId: "epg-e2", ...A },
      { id: "epg-p-trashed", seq: 21, epicId: "epg-e3", ...A },
      { id: "epg-p-plain", seq: 22, epicId: "epg-plain", ...A },
      { id: "epg-p-none", seq: 23, ...A },
    ];
    await db.insert(task).values(
      rows.map((r) => ({
        id: r.id,
        seqNumber: r.seq,
        workspaceId: "epg-ws",
        spaceId: r.spaceId,
        listId: r.listId,
        statusId: r.statusId ?? null,
        title: r.id,
        type: r.type ?? "task",
        reporterId: "epg-u1",
        isArchived: r.archived ?? false,
        deletedAt: r.trashed ? new Date() : null,
      }))
    );
    // epic_id points at rows inserted above, so it is set afterwards.
    for (const r of rows.filter((x) => x.epicId)) {
      await db.update(task).set({ epicId: r.epicId }).where(eq(task.id, r.id));
    }

    const members = rows.filter((r) => r.epicId).map((r) => r.id);
    const idsWhere = async (condition: ReturnType<typeof epicIsVisibleSql>) =>
      (
        await db
          .select({ id: task.id })
          .from(task)
          .where(and(inArray(task.id, members), condition))
      )
        .map((r) => r.id)
        .sort();

    // The viewer opens only the public project.
    const visibleIds = ["epg-sp-a"];
    expect(await idsWhere(epicIsVisibleSql(visibleIds))).toEqual(
      [
        "epg-m-active",
        "epg-m-archived",
        "epg-m-closed",
        "epg-m-hidden",
        "epg-m-open",
        "epg-m-trashed",
      ].sort()
    );
    // The "none" filter is the rest: a pointer to a private, trashed or
    // non-epic task reads as no epic.
    expect(await idsWhere(noEpicSql(visibleIds))).toEqual(
      ["epg-p-plain", "epg-p-private", "epg-p-trashed"].sort()
    );
    // With both projects open, the private epic is visible.
    expect(
      await idsWhere(epicIsVisibleSql(["epg-sp-a", "epg-sp-b"]))
    ).toContain("epg-p-private");

    const member = webActor({
      user: { id: "epg-u2", name: "Member", email: "epg-u2@x.io" },
    });

    // Summaries: only the live visible epics (archived ones still read).
    const summaries = await loadEpicSummaries(
      ["epg-e1", "epg-e2", "epg-e3", "epg-e4", "epg-plain"],
      visibleIds
    );
    expect([...summaries.keys()].sort()).toEqual(["epg-e1", "epg-e4"]);
    const joinable = await loadEpicSummaries(["epg-e1", "epg-e4"], visibleIds, {
      joinableOnly: true,
    });
    expect([...joinable.keys()]).toEqual(["epg-e1"]);

    // Progress: live, non-archived members; the private one is only counted.
    const res = await loadEpicProgress(member, "epg-e1", "epg-ws");
    expect(res.progress).toEqual({ total: 3, closed: 1, hiddenCount: 1 });
    expect(res.totalMembers).toBe(3);
    // Open, then active, then closed, whatever the numbers say.
    expect(res.members.map((m) => m.id)).toEqual([
      "epg-m-open",
      "epg-m-active",
      "epg-m-closed",
    ]);
    expect(res.members[0]).toMatchObject({
      status: { name: "Todo", color: "#111111", type: "OPEN" },
      projectId: "epg-sp-a",
    });

    // Search: live, non-archived epics the member can open.
    expect((await searchEpics(member, "epg-ws", "")).map((e) => e.id)).toEqual([
      "epg-e1",
    ]);
    expect(
      (await searchEpics(member, "epg-ws", "#1")).map((e) => e.id)
    ).toEqual(["epg-e1"]);
    expect(await searchEpics(member, "epg-ws", "epg-e2")).toEqual([]);
  });
});
