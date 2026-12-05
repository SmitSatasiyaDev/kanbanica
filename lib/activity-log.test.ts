import { beforeEach, describe, expect, it, vi } from "vitest";

const values = vi.fn();
const insert = vi.fn(() => ({ values }));

vi.mock("@/lib/db", () => ({
  db: { insert: () => insert() },
}));

import {
  AGENT_META_KEY,
  writeActivityLog,
  writeActivityLogBulk,
} from "./activity-log";

beforeEach(() => {
  values.mockReset();
  values.mockResolvedValue(undefined);
  insert.mockClear();
});

describe("writeActivityLog", () => {
  it("exposes the meta key", () => {
    expect(AGENT_META_KEY).toBe("agentId");
  });

  it("lifts meta.agentId into the agent_id column and strips it from meta", async () => {
    await writeActivityLog("t1", "u1", "title_changed", {
      from: "a",
      agentId: "ag1",
    });
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: "ag1", meta: { from: "a" } })
    );
  });

  it("leaves rows without agentId unchanged", async () => {
    const meta = { from: "a" };
    await writeActivityLog("t1", "u1", "title_changed", meta);
    const [[row]] = values.mock.calls;
    expect(row.agentId).toBeUndefined();
    expect(row.meta).toEqual(meta);
  });

  it("does not lift a non-string agentId", async () => {
    await writeActivityLog("t1", "u1", "title_changed", { agentId: 5 });
    const [[row]] = values.mock.calls;
    expect(row.agentId).toBeUndefined();
    expect(row.meta).toEqual({ agentId: 5 });
  });

  it("does not lift an empty agentId", async () => {
    await writeActivityLog("t1", "u1", "title_changed", { agentId: "" });
    const [[row]] = values.mock.calls;
    expect(row.agentId).toBeUndefined();
    expect(row.meta).toEqual({ agentId: "" });
  });

  it("still swallows insert errors", async () => {
    values.mockRejectedValue(new Error("db down"));
    await expect(
      writeActivityLog("t1", "u1", "title_changed", { agentId: "ag1" })
    ).resolves.toBeUndefined();
  });
});

describe("writeActivityLogBulk", () => {
  it("lifts meta.agentId into the agent_id column and strips it from meta", async () => {
    await writeActivityLogBulk([
      {
        taskId: "t1",
        userId: "u1",
        eventType: "task_created",
        meta: { n: 1, agentId: "ag1" },
      },
    ]);
    const [[[inserted]]] = values.mock.calls;
    expect(inserted).toEqual(
      expect.objectContaining({ agentId: "ag1", meta: { n: 1 } })
    );
  });

  it("leaves rows without agentId unchanged", async () => {
    await writeActivityLogBulk([
      { taskId: "t1", userId: "u1", eventType: "task_created", meta: { n: 1 } },
      { taskId: "t2", userId: "u1", eventType: "task_created" },
    ]);
    const [[rows]] = values.mock.calls;
    expect(rows[0].agentId).toBeUndefined();
    expect(rows[0].meta).toEqual({ n: 1 });
    expect(rows[1].agentId).toBeUndefined();
    expect(rows[1].meta).toEqual({});
  });

  it("does not lift a non-string agentId", async () => {
    await writeActivityLogBulk([
      {
        taskId: "t1",
        userId: "u1",
        eventType: "task_created",
        meta: { agentId: 5 },
      },
    ]);
    const [[[row]]] = values.mock.calls;
    expect(row.agentId).toBeUndefined();
    expect(row.meta).toEqual({ agentId: 5 });
  });

  it("does not lift an empty agentId", async () => {
    await writeActivityLogBulk([
      {
        taskId: "t1",
        userId: "u1",
        eventType: "task_created",
        meta: { agentId: "" },
      },
    ]);
    const [[[row]]] = values.mock.calls;
    expect(row.agentId).toBeUndefined();
    expect(row.meta).toEqual({ agentId: "" });
  });

  it("still swallows insert errors", async () => {
    values.mockRejectedValue(new Error("db down"));
    await expect(
      writeActivityLogBulk([
        {
          taskId: "t1",
          userId: "u1",
          eventType: "task_created",
          meta: { agentId: "ag1" },
        },
      ])
    ).resolves.toBeUndefined();
  });
});
