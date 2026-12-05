import { and, eq, inArray, isNull } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  space,
  taskTemplate,
  user,
  workspace,
  workspaceMember,
} from "@/db/schema";
import { db, dbClient } from "@/lib/db";
import type { Actor } from "@/lib/services/actor";
import {
  deleteCardTemplate,
  saveCardTemplate,
} from "@/lib/services/card-template-service";

// revalidatePath needs a Next request store, which a test run has not got.
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));

// saveCardTemplate upserts through ON CONFLICT with a partial unique index as
// the target. The mocked tests only read the arguments; this runs the upsert on
// a real Postgres with the migrations applied. Off by default: set
// CARD_TEMPLATE_PG_TEST=1 and DATABASE_URL to a scratch database. It writes
// rows under the "ctpg-" id prefix and deletes them afterwards. DATABASE_URL
// must be set explicitly: lib/env.ts falls back to the developer's dev database
// when it is unset, and this test must never write there.
const enabled =
  process.env.CARD_TEMPLATE_PG_TEST === "1" &&
  Boolean(process.env.DATABASE_URL);

const web: Actor = {
  userId: "ctpg-u1",
  name: "Rohit",
  email: "ctpg-u1@x.io",
  source: "web",
  scope: "write",
  workspaceId: null,
};

const body = (text: string) => ({
  type: "doc",
  content: [
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Steps" }],
    },
    { type: "paragraph", content: [{ type: "text", text }] },
  ],
});

const input = (projectId: string | null, name: string) => ({
  workspaceId: "ctpg-ws",
  projectId,
  type: "bug" as const,
  name,
  body: body(name),
  requiredSections: ["Steps"],
  requiredFields: ["priority"],
  enforce: true,
});

async function cleanup() {
  await db.delete(workspace).where(eq(workspace.id, "ctpg-ws"));
  await db.delete(user).where(inArray(user.id, ["ctpg-u1"]));
}

describe.skipIf(!enabled)("card templates on a real Postgres", () => {
  afterAll(async () => {
    await cleanup();
    await dbClient.end();
  });

  it("a second save in the same scope updates the row, never adds one", async () => {
    await cleanup();
    await db
      .insert(user)
      .values({ id: "ctpg-u1", email: "ctpg-u1@x.io", name: "Rohit" });
    await db.insert(workspace).values({
      id: "ctpg-ws",
      name: "WS",
      slug: "ctpg-ws",
      createdBy: "ctpg-u1",
    });
    await db.insert(workspaceMember).values({
      id: "ctpg-m1",
      workspaceId: "ctpg-ws",
      userId: "ctpg-u1",
      role: "OWNER",
      status: "ACTIVE",
    });
    await db.insert(space).values({
      id: "ctpg-sp",
      workspaceId: "ctpg-ws",
      name: "Alpha",
      createdBy: "ctpg-u1",
      isPrivate: false,
    });

    const first = await saveCardTemplate(web, input("ctpg-sp", "Project v1"));
    const second = await saveCardTemplate(web, input("ctpg-sp", "Project v2"));
    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({
      ok: true,
      template: { name: "Project v2", scope: "project" },
    });
    if (!("template" in first && "template" in second)) {
      throw new Error("expected templates");
    }
    expect(second.template.id).toBe(first.template.id);

    const wsFirst = await saveCardTemplate(web, input(null, "Workspace v1"));
    const wsSecond = await saveCardTemplate(web, input(null, "Workspace v2"));
    expect(wsSecond).toMatchObject({
      ok: true,
      template: { name: "Workspace v2", scope: "workspace" },
    });
    if (!("template" in wsFirst && "template" in wsSecond)) {
      throw new Error("expected templates");
    }
    expect(wsSecond.template.id).toBe(wsFirst.template.id);
    expect(wsSecond.template.id).not.toBe(second.template.id);

    const rows = await db
      .select({
        id: taskTemplate.id,
        spaceId: taskTemplate.spaceId,
        name: taskTemplate.name,
        createdBy: taskTemplate.createdBy,
      })
      .from(taskTemplate)
      .where(eq(taskTemplate.workspaceId, "ctpg-ws"));
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.spaceId === "ctpg-sp")).toMatchObject({
      name: "Project v2",
      createdBy: "ctpg-u1",
    });
    const [workspaceRow] = await db
      .select({ name: taskTemplate.name })
      .from(taskTemplate)
      .where(
        and(
          eq(taskTemplate.workspaceId, "ctpg-ws"),
          isNull(taskTemplate.spaceId)
        )
      );
    expect(workspaceRow.name).toBe("Workspace v2");

    expect(await deleteCardTemplate(web, second.template.id)).toEqual({
      ok: true,
    });
    const left = await db
      .select({ id: taskTemplate.id })
      .from(taskTemplate)
      .where(eq(taskTemplate.workspaceId, "ctpg-ws"));
    expect(left).toEqual([{ id: wsFirst.template.id }]);
  });
});
