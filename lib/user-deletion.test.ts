import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  account,
  agent,
  apiToken,
  channelMember,
  checklistTask,
  commentReaction,
  mutedEntity,
  notification,
  pushSubscription,
  savedFilter,
  session as sessionTable,
  spaceMember,
  taskAgentAssignee,
  taskAssignee,
  taskWatcher,
  timeEntry,
  user,
  userEmailPreference,
  userNotificationPreference,
  userOnboardingProgress,
  userSearchHistory,
  workspaceMember,
} from "@/db/schema";
import { purgeUser, soleOwnedWorkspaces } from "@/lib/user-deletion";

const {
  selectMock,
  transactionMock,
  storageDeleteMock,
  deleteCallOrder,
  deleteWheres,
  updateCalls,
  refreshMock,
  events,
  claimRows,
} = vi.hoisted(() => ({
  selectMock: vi.fn(),
  transactionMock: vi.fn(),
  storageDeleteMock: vi.fn(),
  deleteCallOrder: [] as unknown[],
  deleteWheres: [] as { table: unknown; condition: unknown }[],
  // `order` = how many deletes had run when the update happened.
  updateCalls: [] as { table: unknown; order: number; set?: unknown }[],
  refreshMock: vi.fn(),
  // "commit" when the transaction callback resolves, "refresh:<id>" per refresh.
  events: [] as string[],
  // What the claim clear's `.returning()` hands back.
  claimRows: [] as { workspaceId: string }[],
}));

vi.mock("@/lib/db", () => ({
  db: { select: selectMock, transaction: transactionMock },
}));
vi.mock("@/lib/storage", () => ({ storage: { delete: storageDeleteMock } }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: refreshMock }));

interface QueryChain extends PromiseLike<unknown[]> {
  from: () => QueryChain;
  groupBy: () => QueryChain;
  where: () => QueryChain;
}

function createChain(result: unknown[]): QueryChain {
  const chain: QueryChain = {
    from: () => chain,
    where: () => chain,
    groupBy: () => chain,
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    then: (onfulfilled, onrejected) =>
      Promise.resolve(result).then(onfulfilled, onrejected),
  };
  return chain;
}

function queueSelectResults(...batches: unknown[][]) {
  let index = 0;
  selectMock.mockImplementation(() => {
    const result = batches[index] ?? [];
    index += 1;
    return createChain(result);
  });
}

function stubTransaction() {
  transactionMock.mockImplementation(
    async (callback: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        delete: (table: unknown) => {
          deleteCallOrder.push(table);
          return {
            where: (condition: unknown) => {
              deleteWheres.push({ condition, table });
              return Promise.resolve(undefined);
            },
          };
        },
        update: (table: unknown) => {
          updateCalls.push({ table, order: deleteCallOrder.length });
          const call = updateCalls[updateCalls.length - 1];
          const chain = {
            set: (values: unknown) => {
              call.set = values;
              return chain;
            },
            where: () =>
              Object.assign(Promise.resolve(undefined), {
                returning: () => Promise.resolve(claimRows),
              }),
          };
          return chain;
        },
      };
      const result = await callback(tx);
      events.push("commit");
      return result;
    }
  );
}

beforeEach(() => {
  selectMock.mockReset();
  transactionMock.mockReset();
  storageDeleteMock.mockReset();
  refreshMock.mockReset().mockImplementation(async (id: string) => {
    events.push(`refresh:${id}`);
  });
  deleteCallOrder.length = 0;
  deleteWheres.length = 0;
  updateCalls.length = 0;
  events.length = 0;
  claimRows.length = 0;
});

describe("soleOwnedWorkspaces", () => {
  it("returns an empty array and makes only one query when the user owns nothing", async () => {
    queueSelectResults([]);
    const result = await soleOwnedWorkspaces("u1");
    expect(result).toEqual([]);
    expect(selectMock).toHaveBeenCalledTimes(1);
  });

  it("returns a workspace where the user is the sole active owner", async () => {
    queueSelectResults(
      [{ workspaceId: "w1" }],
      [{ workspaceId: "w1", ownerCount: 1 }]
    );
    const result = await soleOwnedWorkspaces("u1");
    expect(result).toEqual(["w1"]);
  });

  it("excludes a workspace that has more than one active owner", async () => {
    queueSelectResults(
      [{ workspaceId: "w1" }],
      [{ workspaceId: "w1", ownerCount: 2 }]
    );
    const result = await soleOwnedWorkspaces("u1");
    expect(result).toEqual([]);
  });

  it("returns only the sole-owned workspaces among several owned ones", async () => {
    queueSelectResults(
      [{ workspaceId: "w1" }, { workspaceId: "w2" }],
      [
        { workspaceId: "w1", ownerCount: 1 },
        { workspaceId: "w2", ownerCount: 2 },
      ]
    );
    const result = await soleOwnedWorkspaces("u1");
    expect(result).toEqual(["w1"]);
  });
});

describe("purgeUser", () => {
  it("deletes in the exact FK-safe order documented in docs/settings.md", async () => {
    stubTransaction();
    await purgeUser("u1", null);
    expect(deleteCallOrder).toEqual([
      notification,
      userNotificationPreference,
      userEmailPreference,
      mutedEntity,
      pushSubscription,
      apiToken,
      userSearchHistory,
      savedFilter,
      userOnboardingProgress,
      taskAssignee,
      taskWatcher,
      timeEntry,
      commentReaction,
      checklistTask,
      spaceMember,
      workspaceMember,
      channelMember,
      sessionTable,
      account,
      user,
    ]);
  });

  it("ends the user's agent sessions and clears their agents' claims in the same transaction", async () => {
    stubTransaction();
    await purgeUser("u1", null);
    expect(transactionMock).toHaveBeenCalledTimes(1);
    expect(updateCalls.map((c) => c.table)).toEqual([agent, taskAgentAssignee]);
    expect(updateCalls[0].set).toMatchObject({ endedAt: expect.any(Date) });
    expect(updateCalls[1].set).toMatchObject({
      workingSince: null,
      note: null,
    });
    // Right after the api tokens go (the apiToken delete is the 6th), before the
    // memberships and the user row.
    const afterTokens = deleteCallOrder.indexOf(apiToken) + 1;
    expect(updateCalls.every((c) => c.order === afterTokens)).toBe(true);
    // The assignment rows themselves are never deleted.
    expect(deleteCallOrder).not.toContain(taskAgentAssignee);
    expect(deleteCallOrder).not.toContain(agent);
  });

  it("refreshes each workspace whose 'working now' claims it cleared, once, after the transaction commits", async () => {
    stubTransaction();
    claimRows.push(
      { workspaceId: "ws-1" },
      { workspaceId: "ws-2" },
      { workspaceId: "ws-1" }
    );
    await purgeUser("u1", null);
    expect(events).toEqual(["commit", "refresh:ws-1", "refresh:ws-2"]);
  });

  it("refreshes nothing when the user had no live claims", async () => {
    stubTransaction();
    await purgeUser("u1", null);
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("refreshes nothing when the transaction fails", async () => {
    stubTransaction();
    claimRows.push({ workspaceId: "ws-1" });
    transactionMock.mockImplementation(
      async (callback: (tx: unknown) => Promise<void>) => {
        await callback({
          delete: () => ({ where: () => Promise.resolve(undefined) }),
          update: () => ({
            set: () => ({
              where: () =>
                Object.assign(Promise.resolve(undefined), {
                  returning: () => Promise.resolve(claimRows),
                }),
            }),
          }),
        });
        throw new Error("rolled back");
      }
    );
    await expect(purgeUser("u1", null)).rejects.toThrow("rolled back");
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("deletes the avatar from storage before the transaction when an imageKey is given", async () => {
    stubTransaction();
    storageDeleteMock.mockResolvedValue(undefined);
    await purgeUser("u1", "avatars/u1/pic.webp");
    expect(storageDeleteMock).toHaveBeenCalledWith("avatars/u1/pic.webp");
    expect(transactionMock).toHaveBeenCalled();
  });

  it("also ends sessions this user opened as someone else (impersonated_by)", async () => {
    stubTransaction();
    await purgeUser("u1", null);
    const sessionDeletes = deleteWheres.filter((d) => d.table === sessionTable);
    expect(sessionDeletes).toHaveLength(1);
    const { sql, params } = new PgDialect().sqlToQuery(
      sessionDeletes[0].condition as SQL
    );
    expect(sql).toContain('"user_id"');
    expect(sql).toContain('"impersonated_by"');
    expect(params).toEqual(["u1", "u1"]);
  });

  it("runs a beforeDelete guard first, inside the transaction", async () => {
    stubTransaction();
    const guard = vi.fn(async () => {
      events.push(`guard:deleted=${deleteCallOrder.length}`);
    });
    await purgeUser("u1", null, { beforeDelete: guard });
    expect(guard).toHaveBeenCalledTimes(1);
    expect(events[0]).toBe("guard:deleted=0");
  });

  it("a refusing guard deletes nothing and refreshes nothing", async () => {
    stubTransaction();
    claimRows.push({ workspaceId: "ws-1" });
    await expect(
      purgeUser("u1", null, {
        beforeDelete: async () => {
          throw new Error("refused");
        },
      })
    ).rejects.toThrow("refused");
    expect(deleteCallOrder).toEqual([]);
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("does not touch storage when imageKey is null", async () => {
    stubTransaction();
    await purgeUser("u1", null);
    expect(storageDeleteMock).not.toHaveBeenCalled();
  });

  it("proceeds with deletion even when storage cleanup fails", async () => {
    stubTransaction();
    storageDeleteMock.mockRejectedValue(new Error("storage down"));
    await expect(
      purgeUser("u1", "avatars/u1/pic.webp")
    ).resolves.toBeUndefined();
    expect(transactionMock).toHaveBeenCalled();
  });
});
