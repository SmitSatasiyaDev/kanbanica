import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import {
  activityLog,
  list,
  space,
  task,
  user,
  workspace,
} from "@/db/schema";
import { searchableActivityMeta } from "@/lib/activity-redaction";
import { db, dbClient } from "@/lib/db";

// searchableActivityMeta is a CASE over a jsonb subtraction and a correlated
// EXISTS: the mocked tests can only read the SQL it renders. This runs it on a
// real Postgres with the migrations applied.
// Off by default: set ACTIVITY_REDACTION_PG_TEST=1 and DATABASE_URL to a
// scratch database. It writes rows under the "arp-" id prefix and deletes them
// afterwards.
const enabled =
  process.env.ACTIVITY_REDACTION_PG_TEST === "1" &&
  Boolean(process.env.DATABASE_URL);

async function cleanup() {
  await db.delete(workspace).where(eq(workspace.id, "arp-ws"));
  await db.delete(user).where(eq(user.id, "arp-u1"));
}

describe.skipIf(!enabled)("searchableActivityMeta on a real Postgres", () => {
  afterAll(async () => {
    await cleanup();
    await dbClient.end();
  });

  it("leaves out names the viewer may not read and keeps the rest", async () => {
    await cleanup();
    await db
      .insert(user)
      .values({ id: "arp-u1", email: "arp-u1@x.io", name: "Owner" });
    await db.insert(workspace).values({
      id: "arp-ws",
      name: "WS",
      slug: "arp-ws",
      createdBy: "arp-u1",
    });
    await db.insert(space).values([
      {
        id: "arp-sp-a",
        workspaceId: "arp-ws",
        name: "Public",
        createdBy: "arp-u1",
      },
      {
        id: "arp-sp-b",
        workspaceId: "arp-ws",
        name: "Private",
        createdBy: "arp-u1",
        isPrivate: true,
      },
    ]);
    await db.insert(list).values([
      { id: "arp-l-a", spaceId: "arp-sp-a", name: "A", createdBy: "arp-u1" },
      { id: "arp-l-b", spaceId: "arp-sp-b", name: "B", createdBy: "arp-u1" },
    ]);
    const A = { spaceId: "arp-sp-a", listId: "arp-l-a" };
    const B = { spaceId: "arp-sp-b", listId: "arp-l-b" };
    const rows: {
      id: string;
      seq: number;
      type: "task" | "epic";
      spaceId: string;
      listId: string;
      trashed?: boolean;
    }[] = [
      { id: "arp-host", seq: 1, type: "task", ...A },
      { id: "arp-e-vis", seq: 2, type: "epic", ...A },
      { id: "arp-e-hid", seq: 3, type: "epic", ...B },
      { id: "arp-e-trashed", seq: 4, type: "epic", trashed: true, ...A },
    ];
    await db.insert(task).values(
      rows.map((r) => ({
        id: r.id,
        seqNumber: r.seq,
        workspaceId: "arp-ws",
        spaceId: r.spaceId,
        listId: r.listId,
        title: r.id,
        type: r.type,
        reporterId: "arp-u1",
        deletedAt: r.trashed ? new Date() : null,
      }))
    );
    const log = (id: string, eventType: string, meta: object) => ({
      id,
      taskId: "arp-host",
      userId: "arp-u1",
      eventType,
      meta,
    });
    await db.insert(activityLog).values([
      // From a private epic to a public one.
      log("arp-a-epic", "epic_changed", {
        from: "arp-e-hid",
        to: "arp-e-vis",
        from_title: "Hidden payroll",
        from_number: 3,
        to_title: "Visible roadmap",
        to_number: 2,
      }),
      // Into an epic that is in the Trash now.
      log("arp-a-trash", "epic_changed", {
        from: null,
        to: "arp-e-trashed",
        from_title: null,
        from_number: null,
        to_title: "Trashed plan",
        to_number: 4,
      }),
      log("arp-a-link", "link_added", {
        targetTaskId: "arp-e-hid",
        target_title: "Secret link",
        target_number: 3,
      }),
      // A task marked as a duplicate of one in the private project, and one in
      // the public project.
      log("arp-a-dup-hid", "marked_duplicate", {
        duplicateOfTaskId: "arp-e-hid",
        target_title: "Secret original",
        target_number: 3,
      }),
      log("arp-a-dup-vis", "marked_duplicate", {
        duplicateOfTaskId: "arp-e-vis",
        target_title: "Public original",
        target_number: 2,
      }),
      // An event type that only starts with the same words is searched whole.
      log("arp-a-dup-other", "marked_duplicate_note", {
        target_title: "Secret original",
      }),
      // Any other event is searched whole.
      log("arp-a-other", "status_changed", {
        to_status_name: "Hidden payroll",
      }),
    ]);

    const hits = async (search: string, accessible: string[]) =>
      (
        await db
          .select({ id: activityLog.id })
          .from(activityLog)
          .where(
            sql`${searchableActivityMeta(activityLog.meta, activityLog.eventType, accessible)} ILIKE ${`%${search}%`} and ${activityLog.taskId} = 'arp-host'`
          )
      )
        .map((r) => r.id)
        .sort();

    const open = ["arp-sp-a"];
    // The hidden epic's title is not searchable, the visible one's is.
    expect(await hits("Hidden payroll", open)).toEqual(["arp-a-other"]);
    expect(await hits("Visible roadmap", open)).toEqual(["arp-a-epic"]);
    // Opening the private project makes its epic's title searchable again.
    expect(await hits("Hidden payroll", ["arp-sp-a", "arp-sp-b"])).toEqual([
      "arp-a-epic",
      "arp-a-other",
    ]);
    // A trashed epic reads as hidden.
    expect(await hits("Trashed plan", open)).toEqual([]);
    // No project open: every epic title and epic id is out of an epic change.
    // Other rows keep their ids.
    expect(await hits("Visible roadmap", [])).toEqual([]);
    expect(await hits("arp-e-vis", [])).toEqual(["arp-a-dup-vis"]);
    // The id of an epic the viewer can't open is not searchable either; the
    // id of one they can open is.
    expect(await hits("arp-e-hid", open)).not.toContain("arp-a-epic");
    expect(await hits("arp-e-vis", open)).toContain("arp-a-epic");
    expect(await hits("arp-e-hid", ["arp-sp-a", "arp-sp-b"])).toContain(
      "arp-a-epic"
    );
    // The link rule from 0.12 still holds.
    expect(await hits("Secret link", open)).toEqual([]);
    expect(await hits("arp-e-hid", open)).toContain("arp-a-link");
    // A marked_duplicate row follows the same rule: the original's title is not
    // searchable, its id and the other keys still are. Another event type with
    // the same start is not touched.
    expect(await hits("Secret original", open)).toEqual(["arp-a-dup-other"]);
    expect(await hits("Public original", open)).toEqual([]);
    expect(await hits("arp-e-hid", open)).toContain("arp-a-dup-hid");
    expect(await hits("arp-e-vis", open)).toContain("arp-a-dup-vis");
  });
});
