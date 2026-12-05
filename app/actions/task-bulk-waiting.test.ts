import { beforeEach, describe, expect, it, vi } from "vitest";
import { authz, dbState, statusRow } from "@/test/authz-mock";

// The web bulk status move into a status with role `waiting_on_owner` tells
// each changed task's human assignees (waiting_on_you), once per person, and
// leaves them out of the ordinary status-changed notification.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  createNotifications: vi.fn(),
  createBulkNotifications: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/workspace-limits", () => ({ requireTaskCapacity: vi.fn() }));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/notifications/create-bulk-notifications", () => ({
  createBulkNotifications: h.createBulkNotifications,
}));
// Only the one test that runs the real fan-out reaches these.
vi.mock("@/lib/sse-clients", () => ({ pushToUser: vi.fn() }));
vi.mock("@/lib/notifications/push", () => ({
  sendPushToUser: vi.fn(async () => undefined),
}));
vi.mock("@/lib/smtp/client", () => ({ isSmtpConfigured: vi.fn(() => false) }));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (importOriginal) =>
  (await import("@/test/authz-mock")).taskContextMock(importOriginal)
);

import { bulkUpdateStatus } from "@/app/actions/task";
import { notification } from "@/db/schema";
import { db } from "@/lib/db";

type BulkCall = {
  triggerType: string;
  actorId: string;
  tasks: { taskId: string; recipientIds: string[]; data: { title: string } }[];
  buildMessage: (group: {
    recipientId: string;
    representativeTaskId: string;
    tasks: { taskId: string; data: { title: string } }[];
  }) => { title: string; body?: string };
};

const bulkCall = (trigger: string) =>
  h.createBulkNotifications.mock.calls
    .map(([c]) => c as BulkCall)
    .find((c) => c.triggerType === trigger);

const affectedRow = (id: string, title: string) => ({
  id,
  title,
  oldStatusId: "st-old",
  oldStatusName: "Todo",
  listId: "list-A",
  externalRef: null,
});

const waitingStatus = (over: Record<string, unknown> = {}) =>
  statusRow({
    id: "st-wait",
    listId: "list-A",
    name: "Waiting on You",
    type: "ACTIVE",
    role: "waiting_on_owner",
    ...over,
  });

beforeEach(() => {
  authz.reset();
  dbState.reset();
  vi.clearAllMocks();
  // One test swaps in the real fan-out; the rest record calls only.
  h.createNotifications.mockReset();
  h.createBulkNotifications.mockReset();
  h.getSession.mockResolvedValue({
    user: { id: "user-1", name: "Mallory", email: "m@example.com" },
  });
  authz.memberships = { "ws-1": "OWNER" };
  authz.spaces = { "space-A": "ws-1" };
});

const run = (ids: string[]) =>
  bulkUpdateStatus("ws-1", "space-A", "list-A", ids, "st-wait");

describe("bulkUpdateStatus into a waiting_on_owner status", () => {
  it("bulkUpdateStatus into a waiting status sends waiting_on_you to assignees, grouped", async () => {
    dbState.selectQueue = [
      [waitingStatus()],
      [affectedRow("t1", "First"), affectedRow("t2", "Second")],
      // watchers
      [],
      // assignees: a1 holds both tasks, a2 only the second
      [
        { taskId: "t1", userId: "a1" },
        { taskId: "t2", userId: "a1" },
        { taskId: "t2", userId: "a2" },
      ],
    ];

    expect(await run(["t1", "t2"])).toEqual({ ok: true });

    const call = bulkCall("waiting_on_you");
    expect(call).toBeDefined();
    expect(call?.actorId).toBe("user-1");
    expect(call?.tasks).toEqual([
      { taskId: "t1", recipientIds: ["a1"], data: { title: "First" } },
      { taskId: "t2", recipientIds: ["a1", "a2"], data: { title: "Second" } },
    ]);
    const message = (titles: string[]) =>
      call?.buildMessage({
        recipientId: "a1",
        representativeTaskId: "t1",
        tasks: titles.map((title, i) => ({
          taskId: `t${i}`,
          data: { title },
        })),
      });
    expect(message(["First"])).toEqual({
      title: 'Mallory is waiting on you: "First"',
    });
    expect(message(["First", "Second"])).toEqual({
      title: "Mallory is waiting on you for 2 tasks",
      body: "First, Second",
    });
    expect(message(["1", "2", "3", "4", "5", "6"])).toEqual({
      title: "Mallory is waiting on you for 6 tasks",
      body: "1, 2, 3, 4, 5…",
    });
  });

  it("leaves them out of the status-changed notification", async () => {
    dbState.selectQueue = [
      [waitingStatus()],
      [affectedRow("t1", "First"), affectedRow("t2", "Second")],
      // watchers: a1 watches both tasks and also holds both; w1 only t1
      [
        { taskId: "t1", userId: "a1" },
        { taskId: "t1", userId: "w1" },
        { taskId: "t2", userId: "a1" },
      ],
      [
        { taskId: "t1", userId: "a1" },
        { taskId: "t2", userId: "a1" },
      ],
    ];

    await run(["t1", "t2"]);

    // t2 has no watcher left once its assignee is dropped, so it is omitted.
    expect(bulkCall("task_status_changed")?.tasks).toEqual([
      { taskId: "t1", recipientIds: ["w1"], data: { title: "First" } },
    ]);
    expect(
      bulkCall("waiting_on_you")?.tasks.map((t) => t.recipientIds)
    ).toEqual([["a1"], ["a1"]]);
  });

  it("a status without the role makes no extra select", async () => {
    dbState.selectQueue = [
      [waitingStatus({ role: "in_review" })],
      [affectedRow("t1", "First")],
      [{ taskId: "t1", userId: "w1" }],
      // Would be the assignee rows; must stay unread.
      [{ taskId: "t1", userId: "a1" }],
    ];

    await run(["t1"]);

    expect(dbState.selectLog).toHaveLength(3);
    expect(dbState.selectQueue).toHaveLength(1);
    expect(bulkCall("waiting_on_you")).toBeUndefined();
    expect(bulkCall("task_status_changed")?.tasks).toEqual([
      { taskId: "t1", recipientIds: ["w1"], data: { title: "First" } },
    ]);
  });

  it("a failure while notifying is logged; the committed move still reports ok and revalidates", async () => {
    dbState.selectQueue = [
      [waitingStatus()],
      [affectedRow("t1", "First")],
      [{ taskId: "t1", userId: "w1" }],
    ];
    // The status look-up and the affected rows read normally; the watcher
    // select fails.
    const real = vi.mocked(db.select).getMockImplementation() as never;
    vi.mocked(db.select)
      .mockImplementationOnce(real)
      .mockImplementationOnce(real)
      .mockImplementationOnce((() => {
        throw new Error("select failed");
      }) as never);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await run(["t1"])).toEqual({ ok: true });

    expect(errorSpy).toHaveBeenCalled();
    expect(h.refreshWorkspace).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("one failing activity row does not stop the other tasks or the fan-outs", async () => {
    dbState.selectQueue = [
      [waitingStatus()],
      [affectedRow("t1", "First"), affectedRow("t2", "Second")],
      [{ taskId: "t1", userId: "w1" }],
      [{ taskId: "t2", userId: "a1" }],
    ];
    h.writeActivityLog.mockRejectedValueOnce(new Error("log failed"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await run(["t1", "t2"])).toEqual({ ok: true });

    // Both tasks were tried, and both notification groups still went out.
    expect(h.writeActivityLog).toHaveBeenCalledTimes(2);
    expect(bulkCall("task_status_changed")?.tasks).toEqual([
      { taskId: "t1", recipientIds: ["w1"], data: { title: "First" } },
    ]);
    expect(bulkCall("waiting_on_you")?.tasks).toEqual([
      { taskId: "t2", recipientIds: ["a1"], data: { title: "Second" } },
    ]);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("through the real notification fan-out, a web mover who is an assignee gets no waiting_on_you", async () => {
    const bulk = await vi.importActual<
      typeof import("@/lib/notifications/create-bulk-notifications")
    >("@/lib/notifications/create-bulk-notifications");
    const create = await vi.importActual<
      typeof import("@/lib/notifications/create-notification")
    >("@/lib/notifications/create-notification");
    h.createBulkNotifications.mockImplementation(bulk.createBulkNotifications);
    h.createNotifications.mockImplementation(create.createNotifications);
    dbState.selectQueue = [
      [waitingStatus()],
      [affectedRow("t1", "First")],
      // watchers
      [],
      // assignees: the mover (user-1) and a1
      [
        { taskId: "t1", userId: "user-1" },
        { taskId: "t1", userId: "a1" },
      ],
      // bulk mute check, then a1's workspace name, mute check and preferences
      [],
      [{ name: "Workspace", icon: null }],
      [],
      [],
    ];

    await run(["t1"]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const stored = dbState.writes
      .filter((w) => w.op === "insert" && w.table === notification)
      .flatMap((w) => w.args[1] as { recipientId: string }[]);
    expect(stored.map((row) => row.recipientId)).toEqual(["a1"]);
  });

  it("a task already in the waiting status sends nothing and makes no assignee select", async () => {
    dbState.selectQueue = [
      [waitingStatus()],
      [{ ...affectedRow("t1", "First"), oldStatusId: "st-wait" }],
      [{ taskId: "t1", userId: "a1" }],
    ];

    await run(["t1"]);

    expect(dbState.selectLog).toHaveLength(2);
    expect(h.createBulkNotifications).not.toHaveBeenCalled();
  });
});
