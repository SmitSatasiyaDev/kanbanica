import { beforeEach, describe, expect, it, vi } from "vitest";
import { task } from "@/db/schema";
import { authz, dbState, taskCtx } from "@/test/authz-mock";

// The web side of epics: the picker search, and the duplicate action keeping a
// card's epic only when the copier can open it. Every rule lives in the epic
// service; these tests pin the wiring.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  searchEpics: vi.fn(),
  requireTaskCapacity: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: vi.fn() }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/workspace-limits", () => ({
  requireTaskCapacity: h.requireTaskCapacity,
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: vi.fn(),
}));
vi.mock("@/lib/notifications/create-bulk-notifications", () => ({
  createBulkNotifications: vi.fn(),
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (importOriginal) =>
  (await import("@/test/authz-mock")).taskContextMock(importOriginal)
);

// searchEpics is replaced only for the action tests; the duplicate tests need
// the real epic service behind loadTaskEpic.
vi.mock("@/lib/services/epic-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/epic-service")>();
  return { ...actual, searchEpics: h.searchEpics };
});

import { searchEpicsAction } from "@/app/actions/epic";
import { duplicateTask } from "@/app/actions/task";

beforeEach(() => {
  authz.reset();
  dbState.reset();
  vi.clearAllMocks();
  h.getSession.mockResolvedValue({
    user: { id: "user-1", name: "Mallory", email: "m@example.com" },
  });
  h.requireTaskCapacity.mockResolvedValue({ seqBase: 41 });
});

describe("searchEpicsAction", () => {
  it("searchEpicsAction is Unauthorized without a session", async () => {
    h.getSession.mockResolvedValue(null);
    expect(await searchEpicsAction("ws-1", "check")).toEqual({
      error: "Unauthorized",
    });
    expect(h.searchEpics).not.toHaveBeenCalled();
  });

  it("searches as the signed-in web user", async () => {
    h.searchEpics.mockResolvedValue([
      { id: "e1", seqNumber: 12, title: "Checkout" },
    ]);
    expect(await searchEpicsAction("ws-1", "check")).toEqual({
      epics: [{ id: "e1", seqNumber: 12, title: "Checkout" }],
    });
    expect(h.searchEpics).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1", source: "web" }),
      "ws-1",
      "check"
    );
  });

  it("a query that is not text reads as empty", async () => {
    h.searchEpics.mockResolvedValue([]);
    await searchEpicsAction("ws-1", 5 as unknown as string);
    expect(h.searchEpics).toHaveBeenCalledWith(expect.anything(), "ws-1", "");
  });

  it("a long query is cut to 200 characters, never in the middle of a character", async () => {
    h.searchEpics.mockResolvedValue([]);
    await searchEpicsAction("ws-1", "a".repeat(5000));
    expect(h.searchEpics).toHaveBeenLastCalledWith(
      expect.anything(),
      "ws-1",
      "a".repeat(200)
    );

    await searchEpicsAction("ws-1", "😀".repeat(250));
    expect(h.searchEpics).toHaveBeenLastCalledWith(
      expect.anything(),
      "ws-1",
      "😀".repeat(200)
    );

    await searchEpicsAction("ws-1", "check");
    expect(h.searchEpics).toHaveBeenLastCalledWith(
      expect.anything(),
      "ws-1",
      "check"
    );
  });
});

describe("duplicateTask and epics", () => {
  const original = {
    id: "t1",
    workspaceId: "ws-1",
    spaceId: "space-B",
    listId: "list-B",
    parentTaskId: null,
    statusId: "st-1",
    title: "Orig",
    description: null,
    priority: "NONE",
    type: "task",
    externalRef: null,
    epicId: "e1",
    reporterId: "user-1",
    reporterAgentId: null,
    dueDateStart: null,
    dueDateEnd: null,
    orderIndex: 1000,
    seqNumber: 7,
    listSpaceId: "space-B",
  };
  const epicRow = {
    id: "e1",
    seqNumber: 12,
    title: "Checkout",
    type: "epic",
    parentTaskId: null,
    isArchived: false,
  };
  const copiedRows = () => {
    const insert = dbState.writes.find(
      (w) => w.op === "insert" && w.table === task
    );
    return insert?.args[insert.args.indexOf("values") + 1] as {
      title: string;
      epicId: string | null;
    }[];
  };

  beforeEach(() => {
    authz.memberships = { "ws-1": "OWNER" };
    authz.spaces = { "space-B": "ws-1" };
  });

  it("copies epic_id when the copier can open the epic's project", async () => {
    authz.spaces = { "space-B": "ws-1", "space-E": "ws-1" };
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ taskId: "e1", workspaceId: "ws-1", spaceId: "space-E" })
    );
    // original, the epic, subtasks, next sibling
    dbState.selectQueue = [[original], [epicRow], [], []];

    const res = await duplicateTask("ws-1", "space-B", "list-B", "t1");

    expect(res).toHaveProperty("taskId");
    expect(copiedRows()[0]).toMatchObject({
      title: "Orig (Copy)",
      epicId: "e1",
    });
  });

  it("drops epic_id when the epic's project is out of reach", async () => {
    // space-E is not one of the copier's projects.
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ taskId: "e1", workspaceId: "ws-1", spaceId: "space-E" })
    );
    dbState.selectQueue = [[original], [], []];

    const res = await duplicateTask("ws-1", "space-B", "list-B", "t1");

    expect(res).toHaveProperty("taskId");
    expect(copiedRows()[0]).toMatchObject({ epicId: null });
  });

  it("an archived epic is not joined by the copy", async () => {
    authz.spaces = { "space-B": "ws-1", "space-E": "ws-1" };
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ taskId: "e1", workspaceId: "ws-1", spaceId: "space-E" })
    );
    dbState.selectQueue = [
      [original],
      [{ ...epicRow, isArchived: true }],
      [],
      [],
    ];

    await duplicateTask("ws-1", "space-B", "list-B", "t1");

    expect(copiedRows()[0]).toMatchObject({ epicId: null });
  });

  it("a trashed epic is not copied either", async () => {
    authz.spaces = { "space-B": "ws-1", "space-E": "ws-1" };
    authz.resolveTaskContext.mockResolvedValue(null);
    dbState.selectQueue = [[original], [], []];

    await duplicateTask("ws-1", "space-B", "list-B", "t1");

    expect(copiedRows()[0]).toMatchObject({ epicId: null });
  });

  it("a card without an epic makes no epic lookup", async () => {
    dbState.selectQueue = [[{ ...original, epicId: null }], [], []];
    await duplicateTask("ws-1", "space-B", "list-B", "t1");
    expect(authz.resolveTaskContext).not.toHaveBeenCalled();
    expect(copiedRows()[0]).toMatchObject({ epicId: null });
  });
});
