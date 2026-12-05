import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireViewAccessMock, dbMock } = vi.hoisted(() => ({
  requireViewAccessMock: vi.fn(),
  dbMock: { select: vi.fn() },
}));

vi.mock("@/lib/permissions", () => ({
  requireViewAccess: requireViewAccessMock,
}));
vi.mock("@/lib/db", () => ({ db: dbMock }));
vi.mock("@/app/actions/custom-field", () => ({
  getCustomFieldsForTasks: vi.fn(),
}));

import { getCustomFieldsForTasks } from "@/app/actions/custom-field";
import {
  EXPORT_BASE_COLUMNS,
  getExportableTasks,
} from "@/lib/import-export/export-tasks";

// Thenable stand-in for a Drizzle select that ends in any of these calls.
function rowsChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "leftJoin", "innerJoin", "where", "limit"]) {
    chain[m] = () => chain;
  }
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

beforeEach(() => {
  requireViewAccessMock.mockReset();
  dbMock.select.mockReset();
  vi.mocked(getCustomFieldsForTasks).mockReset();
});

describe("export columns", () => {
  it("export has Type after Priority and External Ref after Parent Task", () => {
    const columns = [...EXPORT_BASE_COLUMNS];
    expect(columns.indexOf("Type")).toBe(columns.indexOf("Priority") + 1);
    expect(columns.indexOf("External Ref")).toBe(
      columns.indexOf("Parent Task") + 1
    );
  });

  it("writes each task's type and ref, and a blank ref for a task without one", async () => {
    requireViewAccessMock.mockResolvedValue(null);
    vi.mocked(getCustomFieldsForTasks).mockResolvedValue({
      fields: [],
      valuesByTask: {},
    } as never);
    const taskRow = (id: string, over: Record<string, unknown>) => ({
      id,
      seqNumber: 1,
      title: id,
      description: null,
      priority: "HIGH",
      dueDateStart: null,
      dueDateEnd: null,
      parentTaskId: null,
      listId: "l1",
      listName: "L",
      statusName: "Todo",
      createdAt: new Date("2026-12-01T00:00:00Z"),
      updatedAt: new Date("2026-12-02T00:00:00Z"),
      ...over,
    });
    dbMock.select
      .mockReturnValueOnce(
        rowsChain([
          taskRow("a", { type: "bug", externalRef: "JIRA-1" }),
          taskRow("b", { type: "task", externalRef: null }),
        ])
      )
      .mockReturnValueOnce(rowsChain([{ name: "Space" }]))
      .mockReturnValue(rowsChain([]));

    const result = await getExportableTasks("user-1", {
      workspaceId: "ws-1",
      spaceId: "space-1",
    });

    if ("error" in result) {
      throw new Error(result.error);
    }
    expect(result.columns).toEqual([...EXPORT_BASE_COLUMNS]);
    expect(result.rows[0]).toMatchObject({
      Type: "bug",
      "External Ref": "JIRA-1",
    });
    expect(result.rows[1]).toMatchObject({ Type: "task", "External Ref": "" });
  });
});

describe("getExportableTasks", () => {
  it("rejects without querying tasks when the user lacks view access", async () => {
    requireViewAccessMock.mockResolvedValue({ error: "Forbidden" });

    const result = await getExportableTasks("user-1", {
      workspaceId: "ws-1",
      spaceId: "space-1",
    });

    expect(result).toEqual({ error: "Forbidden" });
    expect(dbMock.select).not.toHaveBeenCalled();
  });
});
