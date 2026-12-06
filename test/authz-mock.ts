import { vi } from "vitest";
import type { SpaceAccess, SpaceLevel } from "@/lib/permissions";

// Shared Vitest helpers for authorization tests. A test file wires them up with
//
//   vi.mock("@/lib/permissions", async () => (await import("@/test/authz-mock")).permissionsMock());
//   vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
//   vi.mock("@/lib/services/task-context", async (orig) => (await import("@/test/authz-mock")).taskContextMock(orig));
//
// and then sets `authz` / `dbState` per test. The module instance is shared
// with the test's own static import, so no `vi.hoisted` is needed.
//
// Default row builders describe a "victim" resource in workspace ws-2 /
// space space-V; tests usually give the caller access somewhere else (ws-1 /
// space-A) and check the victim stays out of reach.
//
// How the permission state maps onto the real rules in lib/permissions.ts:
// - `perms` is the *output* of `getSpacePermission` for a MEMBER/GUEST (their
//   effective level), not a raw `space_member` row.
// - The workspace role is `memberships[w]`; when that is unset but `perms` or
//   `visible` hold a pair key of `w`, the user is an implied MEMBER of `w`.
//   No role means no access at all, whatever `perms` says.
// - OWNER/ADMIN always get full_access on a space of their workspace
//   (`spaces`, `perms` or `visible` place a space in a workspace), even over
//   an explicit `perms` entry.
// - `visible` pair keys are public spaces: a MEMBER (explicit or implied) can
//   view them without a perm; a GUEST cannot.
// - `archived` space ids are hidden from the view checks (`canAccessSpace`,
//   `requireViewAccess`, the null-perm branch of `checkSpaceAccess`) and from
//   `getAccessibleSpaceIds` unless `archivedOnly` is true. Like the real code,
//   `getSpacePermission` and the edit/full guards ignore the archive flag.

type Role = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";

const pairKey = (workspaceId: string, spaceId: string) =>
  `${workspaceId}/${spaceId}`;

// Every vi.fn the permissions factory creates, so `authz.reset()` can reset them.
const permissionFns: { mockReset: () => unknown }[] = [];

// ─── Permission state ─────────────────────────────────────────────────────────

export const authz = {
  // Workspace role per workspaceId.
  memberships: {} as Record<string, Role>,
  // Effective MEMBER/GUEST space permission, keyed `${workspaceId}/${spaceId}`.
  perms: {} as Record<string, SpaceLevel>,
  // Pair keys a MEMBER can view without a permission (public spaces).
  visible: [] as string[],
  // spaceId -> workspaceId. OWNER/ADMIN of that workspace get full_access.
  spaces: {} as Record<string, string>,
  // Archived space ids.
  archived: [] as string[],
  resolveTaskContext: vi.fn(),
  // Clears the state and mockReset()s every mock fn: call history and pending
  // once-overrides go; default implementations stay.
  reset() {
    authz.memberships = {};
    authz.perms = {};
    authz.visible = [];
    authz.spaces = {};
    authz.archived = [];
    authz.resolveTaskContext.mockReset();
    for (const fn of permissionFns) {
      fn.mockReset();
    }
  },
};

const pairKeysOf = (workspaceId: string) =>
  [...Object.keys(authz.perms), ...authz.visible].filter((key) =>
    key.startsWith(`${workspaceId}/`)
  );

function roleIn(workspaceId: string): Role | null {
  return (
    authz.memberships[workspaceId] ??
    (pairKeysOf(workspaceId).length > 0 ? "MEMBER" : null)
  );
}

function spaceBelongs(spaceId: string, workspaceId: string): boolean {
  const key = pairKey(workspaceId, spaceId);
  return (
    authz.spaces[spaceId] === workspaceId ||
    key in authz.perms ||
    authz.visible.includes(key)
  );
}

// Mirrors getSpacePermission: no role -> null; space of another workspace ->
// null; OWNER/ADMIN -> full_access; otherwise the effective perm.
function permissionFor(workspaceId: string, spaceId: string): SpaceLevel | null {
  const role = roleIn(workspaceId);
  if (!role || !spaceBelongs(spaceId, workspaceId)) {
    return null;
  }
  if (role === "OWNER" || role === "ADMIN") {
    return "full_access";
  }
  return authz.perms[pairKey(workspaceId, spaceId)] ?? null;
}

// Mirrors getAccessibleSpaceIds membership, before the archive filter.
function reachable(workspaceId: string, spaceId: string): boolean {
  return (
    permissionFor(workspaceId, spaceId) !== null ||
    (roleIn(workspaceId) === "MEMBER" &&
      authz.visible.includes(pairKey(workspaceId, spaceId)))
  );
}

// Mirrors canAccessSpace: reachable and not archived.
function visibleFor(workspaceId: string, spaceId: string): boolean {
  return !authz.archived.includes(spaceId) && reachable(workspaceId, spaceId);
}

// Module factory for `@/lib/permissions`. `hasPermissionLevel` is the real
// function; every lookup answers from `authz` and ignores the userId.
export async function permissionsMock() {
  const actual =
    await vi.importActual<typeof import("@/lib/permissions")>(
      "@/lib/permissions"
    );
  const { hasPermissionLevel } = actual;

  const meets = (p: SpaceLevel | null, min: SpaceLevel) =>
    p !== null && hasPermissionLevel(p, min);

  const mocks = {
    hasPermissionLevel,
    getWorkspaceMembership: vi.fn(async (userId: string, workspaceId: string) => {
      const role = roleIn(workspaceId);
      return role ? { userId, workspaceId, role, status: "ACTIVE" } : null;
    }),
    spaceInWorkspace: vi.fn(async (spaceId: string, workspaceId: string) =>
      spaceBelongs(spaceId, workspaceId)
    ),
    getSpacePermission: vi.fn(
      async (_userId: string, workspaceId: string, spaceId: string) =>
        permissionFor(workspaceId, spaceId)
    ),
    canAccessSpace: vi.fn(
      async (_userId: string, workspaceId: string, spaceId: string) =>
        visibleFor(workspaceId, spaceId)
    ),
    getAccessibleSpaceIds: vi.fn(
      async (_userId: string, workspaceId: string, archivedOnly = false) => {
        const candidates = new Set<string>(
          pairKeysOf(workspaceId).map((key) => key.split("/")[1])
        );
        for (const [s, w] of Object.entries(authz.spaces)) {
          if (w === workspaceId) {
            candidates.add(s);
          }
        }
        return [...candidates].filter(
          (s) =>
            authz.archived.includes(s) === archivedOnly &&
            reachable(workspaceId, s)
        );
      }
    ),
    checkSpaceAccess: vi.fn(
      async (
        _userId: string,
        workspaceId: string,
        spaceId: string,
        minLevel: SpaceLevel
      ): Promise<SpaceAccess> => {
        const p = permissionFor(workspaceId, spaceId);
        if (p !== null) {
          return hasPermissionLevel(p, minLevel) ? "ok" : "forbidden";
        }
        const visible = visibleFor(workspaceId, spaceId);
        if (visible && minLevel === "view") {
          return "ok";
        }
        return visible ? "forbidden" : "not_found";
      }
    ),
    requireViewAccess: vi.fn(
      async (_userId: string, workspaceId: string, spaceId: string) =>
        visibleFor(workspaceId, spaceId) ? null : { error: "Forbidden" }
    ),
    requireEditAccess: vi.fn(
      async (_userId: string, workspaceId: string, spaceId: string) =>
        meets(permissionFor(workspaceId, spaceId), "edit")
          ? null
          : { error: "Forbidden" }
    ),
    requireFullAccess: vi.fn(
      async (_userId: string, workspaceId: string, spaceId: string) =>
        meets(permissionFor(workspaceId, spaceId), "full_access")
          ? null
          : { error: "Forbidden" }
    ),
    requireSpacePermission: vi.fn(
      async (
        _userId: string,
        workspaceId: string,
        spaceId: string,
        minLevel: SpaceLevel
      ) => {
        const p = permissionFor(workspaceId, spaceId);
        if (p === null) {
          // Real code: a public space of this workspace is 403, anything
          // else (private or missing) is 404.
          return authz.visible.includes(pairKey(workspaceId, spaceId))
            ? { error: "Forbidden", status: 403 }
            : { error: "Not found", status: 404 };
        }
        return hasPermissionLevel(p, minLevel)
          ? null
          : { error: "Forbidden", status: 403 };
      }
    ),
  };

  for (const value of Object.values(mocks)) {
    if (vi.isMockFunction(value)) {
      permissionFns.push(value);
    }
  }
  return mocks;
}

// ─── Database ─────────────────────────────────────────────────────────────────

type Write = {
  op: "insert" | "update" | "delete";
  table: unknown;
  // Every chained call after the op, flattened: method name, then its args.
  args: unknown[];
};

type SelectCall = {
  // The table passed to .from(), the mode passed to .for() (a row lock), and
  // whether the select ran inside db.transaction().
  table: unknown;
  lock: string | undefined;
  inTx: boolean;
  // The arguments passed to .orderBy(), for order assertions.
  orderBy?: unknown[];
  // The row limit passed to .limit().
  limit?: number;
  // The clause passed to .where(), so a test can render it with PgDialect and
  // assert how the select is scoped (the mock itself never evaluates it).
  where?: unknown;
};

export const dbState = {
  // One entry per db.select() call, in call order. Empty queue gives [].
  selectQueue: [] as unknown[][],
  writes: [] as Write[],
  // One entry per db.select() call, in call order, for lock-order assertions.
  selectLog: [] as SelectCall[],
  // True while a db.transaction() callback runs.
  inTx: false,
  // One entry per db.execute() call (raw SQL such as an advisory lock), in order.
  executed: [] as unknown[],
  // Empties the queue, writes and select log and mockReset()s the db fns
  // (history and once-overrides go; the default chains stay).
  reset() {
    dbState.selectQueue = [];
    dbState.writes = [];
    dbState.selectLog = [];
    dbState.executed = [];
    dbState.inTx = false;
    for (const fn of Object.values(db)) {
      fn.mockReset();
    }
  },
};

// Thenable select chain fed from `dbState.selectQueue`.
function selectChain() {
  const rows = dbState.selectQueue.shift() ?? [];
  const call: SelectCall = {
    table: undefined,
    lock: undefined,
    inTx: dbState.inTx,
  };
  dbState.selectLog.push(call);
  const chain: Record<string, unknown> = {};
  for (const m of ["leftJoin", "innerJoin", "groupBy"]) {
    chain[m] = () => chain;
  }
  chain.where = (clause: unknown) => {
    call.where = clause;
    return chain;
  };
  chain.limit = (n: number) => {
    call.limit = n;
    return chain;
  };
  chain.orderBy = (...args: unknown[]) => {
    call.orderBy = args;
    return chain;
  };
  chain.from = (table: unknown) => {
    call.table = table;
    return chain;
  };
  chain.for = (mode: string) => {
    call.lock = mode;
    return chain;
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (
    resolve: (v: unknown) => unknown,
    reject?: (e: unknown) => unknown
  ) => Promise.resolve(rows).then(resolve, reject);
  return chain;
}

// Write chain that records into `dbState.writes`. `.returning()` resolves to
// []; awaiting the chain resolves to undefined.
function writeChain(op: Write["op"]) {
  return (table: unknown) => {
    const write: Write = { op, table, args: [] };
    dbState.writes.push(write);
    const chain: Record<string, unknown> = {};
    for (const m of [
      "values",
      "set",
      "where",
      "onConflictDoNothing",
      "onConflictDoUpdate",
    ]) {
      chain[m] = (...a: unknown[]) => {
        write.args.push(m, ...a);
        return chain;
      };
    }
    chain.returning = (...a: unknown[]) => {
      write.args.push("returning", ...a);
      return Promise.resolve([]);
    };
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (
      resolve: (v: unknown) => unknown,
      reject?: (e: unknown) => unknown
    ) => Promise.resolve(undefined).then(resolve, reject);
    return chain;
  };
}

const db = {
  select: vi.fn(selectChain),
  insert: vi.fn(writeChain("insert")),
  update: vi.fn(writeChain("update")),
  delete: vi.fn(writeChain("delete")),
  execute: vi.fn(async (query: unknown) => {
    dbState.executed.push(query);
    return [];
  }),
  transaction: vi.fn(async (cb: (tx: unknown) => unknown) => {
    dbState.inTx = true;
    try {
      return await cb(db);
    } finally {
      dbState.inTx = false;
    }
  }),
};

// Module factory for `@/lib/db`.
export function dbMock() {
  return { db };
}

// ─── Task context ─────────────────────────────────────────────────────────────

// Module factory for `@/lib/services/task-context`: the real exports (paths,
// SQL fragments) with `resolveTaskContext` replaced by `authz.resolveTaskContext`.
export async function taskContextMock(importOriginal: <T>() => Promise<T>) {
  const actual =
    await importOriginal<typeof import("@/lib/services/task-context")>();
  return { ...actual, resolveTaskContext: authz.resolveTaskContext };
}

// ─── Row builders (victim values; overrides are merged) ──────────────────────

export const spaceRow = (o: Record<string, unknown> = {}) => ({
  spaceId: "space-V",
  workspaceId: "ws-2",
  isArchived: false,
  isPrivate: true,
  workspaceStatus: "ACTIVE",
  ...o,
});

export const listRow = (o: Record<string, unknown> = {}) => ({
  listId: "list-V",
  spaceId: "space-V",
  workspaceId: "ws-2",
  isArchived: false,
  spaceIsArchived: false,
  workspaceStatus: "ACTIVE",
  ...o,
});

export const statusRow = (o: Record<string, unknown> = {}) => ({
  statusId: "status-V",
  listId: "list-V",
  spaceId: "space-V",
  workspaceId: "ws-2",
  name: "Done",
  type: "CLOSED",
  isArchived: false,
  spaceIsArchived: false,
  workspaceStatus: "ACTIVE",
  ...o,
});

export const sprintRow = (o: Record<string, unknown> = {}) => ({
  sprintId: "sprint-V",
  spaceId: "space-V",
  workspaceId: "ws-2",
  status: "ACTIVE",
  workspaceStatus: "ACTIVE",
  ...o,
});

export const tagRow = (o: Record<string, unknown> = {}) => ({
  tagId: "tag-V",
  workspaceId: "ws-2",
  name: "urgent",
  workspaceStatus: "ACTIVE",
  ...o,
});

export const channelRow = (o: Record<string, unknown> = {}) => ({
  channelId: "ch-V",
  workspaceId: "ws-2",
  workspaceStatus: "ACTIVE",
  ...o,
});

export const checklistRow = (o: Record<string, unknown> = {}) => ({
  checklistId: "cl-V",
  taskId: "task-V",
  ...o,
});

export const itemRow = (o: Record<string, unknown> = {}) => ({
  itemId: "item-V",
  checklistId: "cl-V",
  taskId: "task-V",
  isChecked: false,
  ...o,
});

export const dependencyRow = (o: Record<string, unknown> = {}) => ({
  dependencyId: "dep-V",
  taskId: "task-V",
  dependsOnTaskId: "task-V2",
  ...o,
});

export const taskCtx = (o: Record<string, unknown> = {}) => ({
  taskId: "task-V",
  workspaceId: "ws-2",
  spaceId: "space-V",
  listId: "list-V",
  statusId: "status-V",
  title: "Victim task",
  ...o,
});
