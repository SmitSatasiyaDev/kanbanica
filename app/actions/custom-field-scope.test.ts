import { beforeEach, describe, expect, it, vi } from "vitest";

// Custom-field value actions must derive a task's location from the task row,
// and definition actions must bind a list to the project the caller names. The
// user below owns ws-1 and has full access to space-A only; victim rows default
// to ws-2 / space-V.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  refreshWorkspace: vi.fn(),
  writeActivityLog: vi.fn(),
  validate: vi.fn(),
  taskIdsInSpace: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/custom-fields/validation", () => ({
  validateCustomFieldValue: h.validate,
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (orig) =>
  (await import("@/test/authz-mock")).taskContextMock(orig)
);
vi.mock("@/lib/services/resource-context", async (orig) => ({
  ...(await orig<typeof import("@/lib/services/resource-context")>()),
  taskIdsInSpace: h.taskIdsInSpace,
}));

import {
  createCustomFieldDefinition,
  deleteCustomFieldValue,
  getCustomFieldDefinitions,
  getCustomFieldsForTasks,
  setCustomFieldValue,
} from "@/app/actions/custom-field";
import { db } from "@/lib/db";
import { authz, dbState, listRow, taskCtx } from "@/test/authz-mock";

const fieldRow = (o: Record<string, unknown> = {}) => ({
  id: "f1",
  workspaceId: "ws-1",
  spaceId: null,
  listId: null,
  name: "Estimate",
  type: "TEXT",
  config: {},
  required: false,
  isArchived: false,
  defaultValue: null,
  ...o,
});

const spaceATask = (o: Record<string, unknown> = {}) =>
  taskCtx({
    workspaceId: "ws-1",
    spaceId: "space-A",
    listId: "list-A",
    ...o,
  });

beforeEach(() => {
  authz.reset();
  dbState.reset();
  for (const fn of Object.values(h)) {
    fn.mockReset();
  }
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  h.validate.mockImplementation(async (_f, _w, value) => ({ value }));
  authz.memberships = { "ws-1": "OWNER" };
  authz.perms = { "ws-1/space-A": "full_access" };
});

describe("setCustomFieldValue", () => {
  it("setCustomFieldValue: own field cannot be written to a ws-2 task", async () => {
    authz.resolveTaskContext.mockResolvedValue(taskCtx());

    expect(
      await setCustomFieldValue("ws-1", "space-A", "task-V", "f1", "x")
    ).toEqual({ error: "Task not found" });
    expect(dbState.writes).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("setCustomFieldValue: field scoped to space-B does not apply to a space-A task", async () => {
    authz.resolveTaskContext.mockResolvedValue(spaceATask());
    dbState.selectQueue.push([fieldRow({ spaceId: "space-B" })]);

    expect(
      await setCustomFieldValue("ws-1", "space-A", "task-V", "f1", "x")
    ).toEqual({ error: "Field not found" });
    expect(dbState.writes).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("setCustomFieldValue: field scoped to another list does not apply", async () => {
    authz.resolveTaskContext.mockResolvedValue(spaceATask());
    dbState.selectQueue.push([
      fieldRow({ spaceId: "space-A", listId: "list-B" }),
    ]);

    expect(
      await setCustomFieldValue("ws-1", "space-A", "task-V", "f1", "x")
    ).toEqual({ error: "Field not found" });
    expect(dbState.writes).toHaveLength(0);
  });

  it("setCustomFieldValue: stale caller space still works when the real space allows it", async () => {
    authz.resolveTaskContext.mockResolvedValue(spaceATask());
    dbState.selectQueue.push([fieldRow({ spaceId: "space-A" })]);

    expect(
      await setCustomFieldValue("ws-9", "space-Z", "task-V", "f1", "x")
    ).toEqual({ ok: true });
    expect(dbState.writes.map((w) => w.op)).toEqual(["insert"]);
    expect(h.validate).toHaveBeenCalledWith(
      expect.objectContaining({ id: "f1" }),
      "ws-1",
      "x"
    );
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-V",
      "u1",
      "custom_field_value_set",
      { fieldId: "f1", fieldName: "Estimate" }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/space-A/settings/custom-fields"],
      { taskId: "task-V" }
    );
  });

  it("setCustomFieldValue: a view-only user gets Forbidden", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/space-A": "view" };
    authz.resolveTaskContext.mockResolvedValue(spaceATask());

    expect(
      await setCustomFieldValue("ws-1", "space-A", "task-V", "f1", "x")
    ).toEqual({ error: "Forbidden" });
    expect(dbState.writes).toHaveLength(0);
  });
});

describe("deleteCustomFieldValue", () => {
  it("deleteCustomFieldValue: cannot clear values on task-B for a guest of space-A", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    authz.perms = { "ws-1/space-A": "edit" };
    authz.spaces = { "space-B": "ws-1" };
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ taskId: "task-B", workspaceId: "ws-1", spaceId: "space-B" })
    );

    expect(
      await deleteCustomFieldValue("ws-1", "space-A", "task-B", "f1")
    ).toEqual({ error: "Task not found" });
    expect(dbState.writes).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("deleteCustomFieldValue: a missing field is an error, not a delete", async () => {
    authz.resolveTaskContext.mockResolvedValue(spaceATask());

    expect(
      await deleteCustomFieldValue("ws-1", "space-A", "task-V", "f-gone")
    ).toEqual({ error: "Field not found" });
    expect(dbState.writes).toHaveLength(0);
  });

  it("deleteCustomFieldValue: stale caller space still works when the real space allows it", async () => {
    authz.resolveTaskContext.mockResolvedValue(spaceATask());
    dbState.selectQueue.push([fieldRow()]);

    expect(
      await deleteCustomFieldValue("ws-9", "space-Z", "task-V", "f1")
    ).toEqual({ ok: true });
    expect(dbState.writes.map((w) => w.op)).toEqual(["delete"]);
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/space-A/settings/custom-fields"],
      { taskId: "task-V" }
    );
  });
});

describe("getCustomFieldsForTasks", () => {
  it("getCustomFieldsForTasks: foreign task ids return no values", async () => {
    h.taskIdsInSpace.mockResolvedValue([]);
    dbState.selectQueue.push([fieldRow()]);

    const res = await getCustomFieldsForTasks("ws-1", "space-A", null, [
      "task-V",
    ]);

    expect(res).toEqual({ fields: [fieldRow()], valuesByTask: {} });
    // Only the field definitions were read: no value query.
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it("getCustomFieldsForTasks: a list from another space is refused", async () => {
    dbState.selectQueue.push([
      listRow({ listId: "list-B", spaceId: "space-B", workspaceId: "ws-1" }),
    ]);

    expect(
      await getCustomFieldsForTasks("ws-1", "space-A", "list-B", ["task-1"])
    ).toEqual({ error: "Forbidden" });
    expect(h.taskIdsInSpace).not.toHaveBeenCalled();
  });
});

describe("custom-field definitions", () => {
  it("createCustomFieldDefinition: list from another space is refused", async () => {
    dbState.selectQueue.push([
      listRow({ listId: "list-B", spaceId: "space-B", workspaceId: "ws-1" }),
    ]);

    expect(
      await createCustomFieldDefinition("ws-1", "space-A", "list-B", {
        name: "Estimate",
        type: "TEXT",
      })
    ).toEqual({ error: "List not found" });
    expect(dbState.writes).toHaveLength(0);
  });

  it("createCustomFieldDefinition: list from another workspace is refused", async () => {
    dbState.selectQueue.push([listRow()]);

    expect(
      await createCustomFieldDefinition("ws-1", "space-A", "list-V", {
        name: "Estimate",
        type: "TEXT",
      })
    ).toEqual({ error: "List not found" });
    expect(dbState.writes).toHaveLength(0);
  });

  it("createCustomFieldDefinition: a list-scoped field still needs its space", async () => {
    expect(
      await createCustomFieldDefinition("ws-1", null, "list-A", {
        name: "Estimate",
        type: "TEXT",
      })
    ).toMatchObject({ error: expect.any(String) });
    expect(dbState.writes).toHaveLength(0);
  });

  it("getCustomFieldDefinitions: a list from another space is refused", async () => {
    dbState.selectQueue.push([
      listRow({ listId: "list-B", spaceId: "space-B", workspaceId: "ws-1" }),
    ]);

    expect(
      await getCustomFieldDefinitions("ws-1", "space-A", "list-B")
    ).toEqual({ error: "List not found" });
  });

  it("getCustomFieldDefinitions: a list without a space is refused", async () => {
    expect(await getCustomFieldDefinitions("ws-1", null, "list-A")).toEqual({
      error: "List not found",
    });
  });
});
