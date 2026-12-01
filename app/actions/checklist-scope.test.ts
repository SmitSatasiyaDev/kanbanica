import { beforeEach, describe, expect, it, vi } from "vitest";

// Checklist actions must derive a checklist's or item's location (workspace /
// project / task) from its own row and ignore the ids the client sends. The
// user below owns ws-1 and has full access to space-A only; the victim rows
// default to ws-2 / space-V.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  refreshWorkspace: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (orig) =>
  (await import("@/test/authz-mock")).taskContextMock(orig)
);

import {
  addChecklistItem,
  createChecklist,
  deleteChecklist,
  deleteChecklistItem,
  toggleChecklistItem,
  updateChecklist,
  updateChecklistItem,
} from "@/app/actions/task-checklist";
import {
  authz,
  checklistRow,
  dbState,
  itemRow,
  taskCtx,
} from "@/test/authz-mock";

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.getSession.mockReset();
  h.refreshWorkspace.mockReset();
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  authz.memberships = { "ws-1": "OWNER" };
  authz.perms = { "ws-1/space-A": "full_access" };
});

const checklistActions: [string, () => Promise<unknown>][] = [
  [
    "updateChecklist",
    () => updateChecklist("ws-1", "space-A", "list-A", "cl-V", "renamed"),
  ],
  [
    "deleteChecklist",
    () => deleteChecklist("ws-1", "space-A", "list-A", "cl-V"),
  ],
  [
    "addChecklistItem",
    () => addChecklistItem("ws-1", "space-A", "list-A", "cl-V", "step"),
  ],
];

const itemActions: [string, () => Promise<unknown>][] = [
  [
    "updateChecklistItem",
    () => updateChecklistItem("ws-1", "space-A", "list-A", "item-V", "renamed"),
  ],
  [
    "toggleChecklistItem",
    () => toggleChecklistItem("ws-1", "space-A", "list-A", "item-V"),
  ],
  [
    "deleteChecklistItem",
    () => deleteChecklistItem("ws-1", "space-A", "list-A", "item-V"),
  ],
];

describe("checklist actions", () => {
  it.each(checklistActions)(
    "%s: cannot touch a ws-2 checklist through a ws-1 space",
    async (_name, call) => {
      dbState.selectQueue.push([checklistRow()]);
      authz.resolveTaskContext.mockResolvedValue(taskCtx());

      expect(await call()).toEqual({ error: "Checklist not found" });
      expect(dbState.writes).toHaveLength(0);
      expect(h.refreshWorkspace).not.toHaveBeenCalled();
    }
  );

  it.each(itemActions)(
    "%s: cannot touch a ws-2 item through a ws-1 space",
    async (_name, call) => {
      dbState.selectQueue.push([itemRow()]);
      authz.resolveTaskContext.mockResolvedValue(taskCtx());

      expect(await call()).toEqual({ error: "Item not found" });
      expect(dbState.writes).toHaveLength(0);
      expect(h.refreshWorkspace).not.toHaveBeenCalled();
    }
  );

  it("createChecklist: cannot add to a ws-2 task", async () => {
    authz.resolveTaskContext.mockResolvedValue(taskCtx());

    expect(
      await createChecklist("ws-1", "space-A", "list-A", "task-V", "Plan")
    ).toEqual({ error: "Task not found" });
    expect(dbState.writes).toHaveLength(0);
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("checklist: guest edit on space-A cannot touch cl-B in private space-B", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    authz.perms = { "ws-1/space-A": "edit" };
    authz.spaces = { "space-B": "ws-1" };
    dbState.selectQueue.push([
      checklistRow({ checklistId: "cl-B", taskId: "task-B" }),
    ]);
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ taskId: "task-B", workspaceId: "ws-1", spaceId: "space-B" })
    );

    expect(
      await deleteChecklist("ws-1", "space-A", "list-A", "cl-B")
    ).toEqual({ error: "Checklist not found" });
    expect(dbState.writes).toHaveLength(0);
  });

  it("checklist: a view-only user gets Forbidden on a checklist they can see", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/space-A": "view" };
    dbState.selectQueue.push([checklistRow()]);
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ workspaceId: "ws-1", spaceId: "space-A", listId: "list-A" })
    );

    expect(
      await updateChecklist("ws-1", "space-A", "list-A", "cl-V", "renamed")
    ).toEqual({ error: "Forbidden" });
    expect(dbState.writes).toHaveLength(0);
  });

  it("checklist: stale caller space still works when the real space allows it", async () => {
    dbState.selectQueue.push([checklistRow()], [{ max: 0 }]);
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ workspaceId: "ws-1", spaceId: "space-A", listId: "list-A" })
    );

    const res = await addChecklistItem(
      "ws-9",
      "space-Z",
      "list-Z",
      "cl-V",
      "step"
    );

    expect(res).toEqual({ itemId: expect.any(String) });
    expect(dbState.writes.map((w) => w.op)).toEqual(["insert"]);
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/space-A/list/list-A"],
      { taskId: "task-V" }
    );
  });

  it("toggleChecklistItem: flips the stored state from the item row", async () => {
    dbState.selectQueue.push([itemRow({ isChecked: true })]);
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ workspaceId: "ws-1", spaceId: "space-A", listId: "list-A" })
    );

    expect(
      await toggleChecklistItem("ws-1", "space-A", "list-A", "item-V")
    ).toEqual({ isChecked: false });
    expect(dbState.writes.map((w) => w.op)).toEqual(["update"]);
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/space-A/list/list-A"],
      { taskId: "task-V" }
    );
  });

  it("createChecklist: inserts against the task id from the resolved context", async () => {
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ workspaceId: "ws-1", spaceId: "space-A", listId: "list-A" })
    );
    dbState.selectQueue.push([{ max: 0 }]);

    const res = await createChecklist(
      "ws-9",
      "space-Z",
      "list-Z",
      "task-V",
      "Plan"
    );

    expect(res).toEqual({ checklistId: expect.any(String) });
    expect(dbState.writes).toHaveLength(1);
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/space-A/list/list-A"],
      { taskId: "task-V" }
    );
  });
});
