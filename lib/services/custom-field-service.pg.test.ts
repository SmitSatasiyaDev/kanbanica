import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  customFieldDefinition,
  customFieldValue,
  list,
  space,
  task,
  user,
  workspace,
  workspaceMember,
} from "@/db/schema";
import { db, dbClient } from "@/lib/db";
import type { Actor } from "@/lib/services/actor";
import { webActor } from "@/lib/services/actor";
import {
  deleteCustomFieldValue,
  setCustomFieldValue,
} from "@/lib/services/custom-field-service";

// The service decides "changed" with one INSERT ... ON CONFLICT DO UPDATE ...
// WHERE ... IS DISTINCT FROM ... RETURNING and one DELETE ... RETURNING, which
// the mocked tests can only read. This runs them on a real Postgres with the
// migrations applied. Off by default: set CUSTOM_FIELD_PG_TEST=1 and
// DATABASE_URL to a scratch database. It writes rows under the "cfpg-" id
// prefix and deletes them afterwards.
// DATABASE_URL must be set explicitly: lib/env.ts falls back to the developer's
// dev database when it is unset, and this test must never write there.
const enabled =
  process.env.CUSTOM_FIELD_PG_TEST === "1" && Boolean(process.env.DATABASE_URL);

// revalidatePath needs a Next request; the realtime refresh is not under test.
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: vi.fn(async () => undefined),
}));

const mcp: Actor = {
  userId: "cfpg-u1",
  name: "Una",
  email: "cfpg-u1@x.io",
  source: "mcp",
  tokenId: "tok",
  scope: "write",
  workspaceId: null,
};

async function cleanup() {
  await db.delete(workspace).where(eq(workspace.id, "cfpg-ws"));
  await db.delete(user).where(inArray(user.id, ["cfpg-u1"]));
}

const countLogs = async () =>
  (
    await db
      .select({ id: activityLog.id })
      .from(activityLog)
      .where(eq(activityLog.taskId, "cfpg-t1"))
  ).length;

describe.skipIf(!enabled)("custom field values on a real Postgres", () => {
  afterAll(async () => {
    await cleanup();
    await dbClient.end();
  });

  it("reports changed only when the stored value differs", async () => {
    await cleanup();
    await db.insert(user).values({
      id: "cfpg-u1",
      email: "cfpg-u1@x.io",
      name: "Una",
    });
    await db.insert(workspace).values({
      id: "cfpg-ws",
      name: "WS",
      slug: "cfpg-ws",
      createdBy: "cfpg-u1",
    });
    await db.insert(workspaceMember).values({
      id: "cfpg-m1",
      workspaceId: "cfpg-ws",
      userId: "cfpg-u1",
      role: "OWNER",
      status: "ACTIVE",
    });
    await db.insert(space).values({
      id: "cfpg-sp",
      workspaceId: "cfpg-ws",
      name: "Alpha",
      createdBy: "cfpg-u1",
      isPrivate: false,
    });
    await db.insert(list).values([
      {
        id: "cfpg-l1",
        spaceId: "cfpg-sp",
        name: "Board",
        createdBy: "cfpg-u1",
      },
      {
        id: "cfpg-l2",
        spaceId: "cfpg-sp",
        name: "Other",
        createdBy: "cfpg-u1",
      },
    ]);
    await db.insert(task).values({
      id: "cfpg-t1",
      seqNumber: 1,
      workspaceId: "cfpg-ws",
      spaceId: "cfpg-sp",
      listId: "cfpg-l1",
      title: "Task",
      reporterId: "cfpg-u1",
    });
    const options = [
      { id: "o1", label: "High" },
      { id: "o2", label: "Low" },
    ];
    // Two fields share the slug: the workspace-wide one applies to the task's
    // list, the one scoped to another list must not (no ambiguity).
    await db.insert(customFieldDefinition).values([
      {
        id: "cfpg-f1",
        workspaceId: "cfpg-ws",
        name: "Severity",
        slug: "severity",
        type: "SINGLE_SELECT",
        config: { options },
      },
      {
        id: "cfpg-f2",
        workspaceId: "cfpg-ws",
        spaceId: "cfpg-sp",
        listId: "cfpg-l2",
        name: "Severity",
        slug: "severity",
        type: "SINGLE_SELECT",
        config: { options },
      },
    ]);

    const set = (value: unknown) =>
      setCustomFieldValue(mcp, "cfpg-t1", "severity", value, {
        coerce: true,
      });
    const stored = async () =>
      (
        await db
          .select({ value: customFieldValue.value })
          .from(customFieldValue)
          .where(eq(customFieldValue.taskId, "cfpg-t1"))
      ).map((row) => row.value);

    expect(await set("High")).toMatchObject({
      ok: true,
      value: "o1",
      changed: true,
    });
    expect(await stored()).toEqual(["o1"]);

    expect(await set("o1")).toMatchObject({ ok: true, changed: false });
    expect(await stored()).toEqual(["o1"]);

    expect(await set("low")).toMatchObject({
      ok: true,
      value: "o2",
      changed: true,
    });
    expect(await stored()).toEqual(["o2"]);

    expect(await deleteCustomFieldValue(mcp, "cfpg-t1", "severity")).toEqual({
      ok: true,
      changed: true,
    });
    expect(await stored()).toEqual([]);
    expect(await deleteCustomFieldValue(mcp, "cfpg-t1", "severity")).toEqual({
      ok: true,
      changed: false,
    });

    // set, set(changed), clear: the two no-ops wrote no activity row.
    expect(await countLogs()).toBe(3);

    // The web path keeps its old behavior: every save reports and logs a change.
    const web = webActor({ user: { id: "cfpg-u1", name: "Una", email: "" } });
    const webSet = () =>
      setCustomFieldValue(web, "cfpg-t1", "cfpg-f1", "o1", { coerce: false });
    expect(await webSet()).toMatchObject({ ok: true, changed: true });
    expect(await webSet()).toMatchObject({ ok: true, changed: true });
    expect(await countLogs()).toBe(5);
  });
});
