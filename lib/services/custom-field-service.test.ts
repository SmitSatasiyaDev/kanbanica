import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";
import type { TaskContext } from "@/lib/services/task-context";

// The service runs against a small database stand-in so each test controls what
// a select returns and what an upsert or delete reports back through RETURNING.
// Permissions and the task location come from the shared authz mock.

type Upsert = {
  table: unknown;
  values: Record<string, unknown> | undefined;
  conflict:
    | { target: unknown; set: Record<string, unknown>; setWhere?: unknown }
    | undefined;
  returning: boolean;
};

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  selectCalls: [] as { where: unknown }[],
  upserts: [] as unknown[],
  insertReturning: [] as unknown[][],
  deletes: [] as { table: unknown; returning: boolean }[],
  deleteReturning: [] as unknown[][],
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
}));

vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/services/task-context", async (orig) =>
  (await import("@/test/authz-mock")).taskContextMock(orig)
);

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const call: { where: unknown } = { where: undefined };
  h.selectCalls.push(call);
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "leftJoin", "innerJoin", "orderBy", "limit"]) {
    chain[m] = () => chain;
  }
  chain.where = (w: unknown) => {
    call.where = w;
    return chain;
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

function insertChain(table: unknown) {
  const record: Upsert = {
    table,
    values: undefined,
    conflict: undefined,
    returning: false,
  };
  h.upserts.push(record);
  const chain: Record<string, unknown> = {};
  chain.values = (v: Record<string, unknown>) => {
    record.values = v;
    return chain;
  };
  chain.onConflictDoUpdate = (c: Upsert["conflict"]) => {
    record.conflict = c;
    return chain;
  };
  chain.returning = () => {
    record.returning = true;
    return Promise.resolve(h.insertReturning.shift() ?? []);
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(undefined).then(resolve);
  return chain;
}

function deleteChain(table: unknown) {
  const record = { table, returning: false };
  h.deletes.push(record);
  const chain: Record<string, unknown> = {};
  chain.where = () => chain;
  chain.returning = () => {
    record.returning = true;
    return Promise.resolve(h.deleteReturning.shift() ?? []);
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(undefined).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(selectChain),
    insert: vi.fn(insertChain),
    delete: vi.fn(deleteChain),
  },
}));

import { customFieldValue } from "@/db/schema";
import { db } from "@/lib/db";
import { webActor } from "@/lib/services/actor";
import {
  DUPLICATE_FIELD_ERROR,
  deleteCustomFieldValue,
  FIELD_REQUIRED_CODE,
  INVALID_FIELD_VALUE_CODE,
  listApplicableFields,
  loadTaskCustomFields,
  prepareCustomFieldValues,
  SLUG_AMBIGUOUS_ERROR,
  setCustomFieldValue,
} from "@/lib/services/custom-field-service";
import { authz, listRow, taskCtx } from "@/test/authz-mock";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

const mcp = (over: Partial<Actor> = {}): Actor => ({
  userId: "u1",
  name: "Una",
  email: "u@x.io",
  source: "mcp",
  tokenId: "tok",
  scope: "write",
  workspaceId: null,
  ...over,
});

const ctx = (over: Record<string, unknown> = {}): TaskContext => ({
  ...taskCtx({
    taskId: "t1",
    workspaceId: "ws-1",
    spaceId: "sp-1",
    listId: "l1",
    ...over,
  }),
  externalRef: null,
});

const field = (over: Record<string, unknown> = {}) => ({
  id: "f1",
  workspaceId: "ws-1",
  spaceId: null,
  listId: null,
  name: "Severity",
  slug: "severity",
  description: null,
  placeholder: null,
  type: "SINGLE_SELECT",
  config: {
    options: [
      { id: "o1", label: "High" },
      { id: "o2", label: "Low" },
    ],
  },
  defaultValue: null,
  required: false,
  isArchived: false,
  archivedAt: null,
  orderIndex: 1000,
  ...over,
});

const upsertOf = (i = 0) => h.upserts[i] as Upsert;

beforeEach(() => {
  vi.clearAllMocks();
  authz.reset();
  h.selectQueue.length = 0;
  h.selectCalls.length = 0;
  h.upserts.length = 0;
  h.insertReturning.length = 0;
  h.deletes.length = 0;
  h.deleteReturning.length = 0;
  authz.memberships = { "ws-1": "MEMBER" };
  authz.perms = { "ws-1/sp-1": "edit" };
  authz.resolveTaskContext.mockResolvedValue(ctx());
});

describe("setCustomFieldValue field lookup", () => {
  it("an id wins over a slug", async () => {
    h.selectQueue.push([field({ id: "f1", slug: "other" })]);
    h.insertReturning.push([{ id: "v1" }]);

    const res = await setCustomFieldValue(mcp(), "t1", "f1", "high", {
      coerce: true,
    });

    expect(res).toMatchObject({ ok: true, field: { id: "f1" } });
    // Only the id select ran: the slug select was never needed.
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(1);
    expect(upsertOf().values).toMatchObject({ fieldId: "f1" });
  });

  it("falls back to the lowercased slug when no id matches", async () => {
    h.selectQueue.push([], [field()]);
    h.insertReturning.push([{ id: "v1" }]);

    const res = await setCustomFieldValue(mcp(), "t1", " Severity ", "low", {
      coerce: true,
    });

    expect(res).toMatchObject({
      ok: true,
      field: { id: "f1", slug: "severity" },
    });
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(2);
    expect(render(h.selectCalls[1].where).params).toContain("severity");
  });

  it("the slug select is scoped to the workspace, the project and the list", async () => {
    h.selectQueue.push([], [field()]);
    h.insertReturning.push([{ id: "v1" }]);

    await setCustomFieldValue(mcp(), "t1", "severity", "high", {
      coerce: true,
    });

    const slugWhere = render(h.selectCalls[1].where);
    expect(slugWhere.params).toEqual(["ws-1", "severity", "sp-1", "l1"]);
    expect(slugWhere.sql).toContain('"custom_field_definition"."slug" = $2');
    expect(slugWhere.sql).toContain(
      '("custom_field_definition"."space_id" is null or "custom_field_definition"."space_id" = $3)'
    );
    expect(slugWhere.sql).toContain(
      '("custom_field_definition"."list_id" is null or "custom_field_definition"."list_id" = $4)'
    );
  });

  it("the slug select of a card with no list only reaches fields without a list", async () => {
    authz.resolveTaskContext.mockResolvedValue(ctx({ listId: null }));
    h.selectQueue.push([], [field()]);
    h.insertReturning.push([{ id: "v1" }]);

    await setCustomFieldValue(mcp(), "t1", "severity", "high", {
      coerce: true,
    });

    const slugWhere = render(h.selectCalls[1].where);
    expect(slugWhere.params).toEqual(["ws-1", "severity", "sp-1"]);
    expect(slugWhere.sql).toContain(
      '"custom_field_definition"."list_id" is null'
    );
    expect(slugWhere.sql).not.toContain(
      '"custom_field_definition"."list_id" ='
    );
  });

  it("a list-scoped field of another list does not apply by id", async () => {
    h.selectQueue.push([field({ listId: "l-other", spaceId: null })], []);

    expect(
      await setCustomFieldValue(mcp(), "t1", "f1", "high", { coerce: true })
    ).toEqual({ error: "Field not found" });
    expect(h.upserts).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a list-scoped field of another list does not apply to the web path either", async () => {
    h.selectQueue.push([field({ listId: "l-other", spaceId: null })]);

    expect(
      await setCustomFieldValue(
        webActor({ user: { id: "u1", name: "Una", email: "" } }),
        "t1",
        "f1",
        "o1",
        { coerce: false }
      )
    ).toEqual({ error: "Field not found" });
    expect(h.upserts).toHaveLength(0);
  });

  it("a slug used by two applicable fields is refused", async () => {
    h.selectQueue.push(
      [],
      [field({ id: "a" }), field({ id: "b", spaceId: "sp-1" })]
    );

    const res = await setCustomFieldValue(mcp(), "t1", "severity", "high", {
      coerce: true,
    });

    expect(res).toEqual({ error: SLUG_AMBIGUOUS_ERROR });
    expect(SLUG_AMBIGUOUS_ERROR).toBe(
      "Two fields here use that slug. Pass the field id from list_custom_fields."
    );
    expect(h.upserts).toHaveLength(0);
  });

  it("an active field beats an archived one that shares its slug", async () => {
    h.selectQueue.push(
      [],
      [field({ id: "old", isArchived: true }), field({ id: "new" })]
    );
    h.insertReturning.push([{ id: "v1" }]);

    const res = await setCustomFieldValue(mcp(), "t1", "severity", "high", {
      coerce: true,
    });

    expect(res).toMatchObject({ ok: true, field: { id: "new" } });
  });

  it("an unknown field is Field not found", async () => {
    h.selectQueue.push([], []);

    expect(
      await setCustomFieldValue(mcp(), "t1", "nope", "high", { coerce: true })
    ).toEqual({ error: "Field not found" });
  });

  it("a field scoped to another project does not apply", async () => {
    h.selectQueue.push([field({ spaceId: "sp-other" })], []);

    expect(
      await setCustomFieldValue(mcp(), "t1", "f1", "high", { coerce: true })
    ).toEqual({ error: "Field not found" });
    expect(h.upserts).toHaveLength(0);
  });

  it("an archived field is refused", async () => {
    h.selectQueue.push([field({ isArchived: true })]);
    expect(
      await setCustomFieldValue(mcp(), "t1", "f1", "high", { coerce: true })
    ).toEqual({ error: "This field is archived" });

    h.selectQueue.push([], [field({ isArchived: true })]);
    expect(
      await setCustomFieldValue(mcp(), "t1", "severity", "high", {
        coerce: true,
      })
    ).toEqual({ error: "This field is archived" });

    h.selectQueue.push([field({ isArchived: true })]);
    expect(
      await deleteCustomFieldValue(mcp(), "t1", "f1", { coerce: true })
    ).toEqual({ error: "This field is archived" });
    expect(h.upserts).toHaveLength(0);
    expect(h.deletes).toHaveLength(0);
  });
});

describe("setCustomFieldValue access", () => {
  it("View-only gets Forbidden", async () => {
    authz.perms = { "ws-1/sp-1": "view" };

    expect(
      await setCustomFieldValue(mcp(), "t1", "f1", "high", { coerce: true })
    ).toEqual({ error: "Forbidden" });
    expect(await deleteCustomFieldValue(mcp(), "t1", "f1")).toEqual({
      error: "Forbidden",
    });
    expect(vi.mocked(db.select)).not.toHaveBeenCalled();
    expect(h.upserts).toHaveLength(0);
  });

  it("a named agent without a grant gets Task not found", async () => {
    const agent = mcp({
      agent: {
        id: "ag1",
        name: "Bot",
        image: null,
        workspaceId: "ws-1",
        grants: {},
      },
    });

    expect(
      await setCustomFieldValue(agent, "t1", "f1", "high", { coerce: true })
    ).toEqual({ error: "Task not found" });
    expect(await deleteCustomFieldValue(agent, "t1", "f1")).toEqual({
      error: "Task not found",
    });
    expect(h.upserts).toHaveLength(0);
  });

  it("a read-only token is refused before anything is read", async () => {
    expect(
      await setCustomFieldValue(mcp({ scope: "read" }), "t1", "f1", "high", {
        coerce: true,
      })
    ).toEqual({ error: "This token is read-only." });
    expect(authz.resolveTaskContext).not.toHaveBeenCalled();
  });

  it("a task the actor cannot resolve is Task not found", async () => {
    authz.resolveTaskContext.mockResolvedValue(null);

    expect(
      await setCustomFieldValue(mcp(), "t1", "f1", "high", { coerce: true })
    ).toEqual({ error: "Task not found" });
  });
});

describe("setCustomFieldValue writes", () => {
  it("coerces a label, stores the id and reports the label", async () => {
    h.selectQueue.push([field()]);
    h.insertReturning.push([{ id: "v1" }]);

    const res = await setCustomFieldValue(mcp(), "t1", "f1", " HIGH ", {
      coerce: true,
    });

    expect(res).toEqual({
      ok: true,
      field: {
        id: "f1",
        slug: "severity",
        name: "Severity",
        type: "SINGLE_SELECT",
        required: false,
        description: null,
        options: [
          { id: "o1", label: "High" },
          { id: "o2", label: "Low" },
        ],
      },
      value: "o1",
      display: "High",
      changed: true,
    });
    expect(upsertOf().table).toBe(customFieldValue);
    expect(upsertOf().values).toMatchObject({
      taskId: "t1",
      fieldId: "f1",
      value: "o1",
    });
  });

  it("writes with INSERT ON CONFLICT DO UPDATE WHERE the value differs, then RETURNING", async () => {
    h.selectQueue.push([field()]);
    h.insertReturning.push([{ id: "v1" }]);

    await setCustomFieldValue(mcp(), "t1", "f1", "high", { coerce: true });

    const upsert = upsertOf();
    expect(upsert.returning).toBe(true);
    expect(upsert.conflict?.set).toMatchObject({ value: "o1" });
    const where = render(upsert.conflict?.setWhere).sql;
    expect(where).toContain("is distinct from excluded.value");
    expect(where).toContain('"custom_field_value"."value"');
    // No select-then-upsert: only the field lookup was read.
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(1);
  });

  it("setting the same value changes nothing and logs nothing", async () => {
    h.selectQueue.push([field()]);
    h.insertReturning.push([]);

    const res = await setCustomFieldValue(mcp(), "t1", "f1", "o1", {
      coerce: true,
    });

    expect(res).toMatchObject({ ok: true, value: "o1", changed: false });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a changed value logs once and refreshes the list page", async () => {
    h.selectQueue.push([field()]);
    h.insertReturning.push([{ id: "v1" }]);

    await setCustomFieldValue(mcp(), "t1", "f1", "o2", { coerce: true });

    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledExactlyOnceWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1"],
      { taskId: "t1" }
    );
  });

  it("agent writes log with withActorSource", async () => {
    const agent = mcp({
      agent: {
        id: "ag1",
        name: "Bot",
        image: null,
        workspaceId: "ws-1",
        grants: { "sp-1": "edit" },
      },
      session: {
        id: "sess-1",
        name: "Session",
        label: null,
        parentAgentId: "ag1",
        hasWritten: false,
      },
    });
    h.selectQueue.push([field()]);
    h.insertReturning.push([{ id: "v1" }]);

    const res = await setCustomFieldValue(agent, "t1", "f1", "o1", {
      coerce: true,
    });

    expect(res).toMatchObject({ ok: true, changed: true });
    expect(h.writeActivityLog).toHaveBeenCalledExactlyOnceWith(
      "t1",
      "u1",
      "custom_field_value_set",
      {
        fieldId: "f1",
        fieldName: "Severity",
        source: "mcp",
        agentId: "sess-1",
      }
    );
  });

  it("an invalid value gets INVALID_FIELD_VALUE and writes nothing", async () => {
    h.selectQueue.push([field({ type: "TEXT", config: {} })]);

    const res = await setCustomFieldValue(mcp(), "t1", "f1", "x".repeat(5001), {
      coerce: true,
    });

    expect(res).toEqual({
      error: "TEXT values are at most 5000 characters.",
      code: INVALID_FIELD_VALUE_CODE,
    });
    expect(INVALID_FIELD_VALUE_CODE).toBe("INVALID_FIELD_VALUE");
    expect(h.upserts).toHaveLength(0);
  });

  it("the validator's own range error carries the code too", async () => {
    h.selectQueue.push([field({ type: "NUMBER", config: { max: 10 } })]);

    expect(
      await setCustomFieldValue(mcp(), "t1", "f1", 11, { coerce: true })
    ).toEqual({
      error: "Value must be at most 10",
      code: INVALID_FIELD_VALUE_CODE,
    });
  });

  it("PERSON me stores the actor and the display is their name", async () => {
    h.selectQueue.push(
      [field({ type: "PERSON", config: {} })],
      [{ userId: "u1", name: "Una", email: "u@x.io" }]
    );
    h.insertReturning.push([{ id: "v1" }]);

    const res = await setCustomFieldValue(mcp(), "t1", "f1", "me", {
      coerce: true,
    });

    expect(upsertOf().values).toMatchObject({ value: "u1" });
    expect(res).toMatchObject({ ok: true, value: "u1", display: "Una" });
  });

  it("DATE is stored at midnight UTC and read back as the day", async () => {
    h.selectQueue.push([field({ type: "DATE", config: {} })]);
    h.insertReturning.push([{ id: "v1" }]);

    const res = await setCustomFieldValue(mcp(), "t1", "f1", "2026-12-05", {
      coerce: true,
    });

    expect(upsertOf().values).toMatchObject({
      value: "2026-12-05T00:00:00.000Z",
    });
    expect(res).toMatchObject({
      value: "2026-12-05",
      display: "2026-12-05",
    });
  });

  it("CHECKBOX false is a value, not a clear", async () => {
    h.selectQueue.push([field({ type: "CHECKBOX", config: {} })]);
    h.insertReturning.push([{ id: "v1" }]);

    const res = await setCustomFieldValue(mcp(), "t1", "f1", false, {
      coerce: true,
    });

    expect(res).toMatchObject({ ok: true, value: false, display: "No" });
    expect(h.deletes).toHaveLength(0);
  });
});

describe("clearing a value", () => {
  it("null clears and a required field returns code FIELD_REQUIRED", async () => {
    h.selectQueue.push([field({ required: true })]);

    const res = await setCustomFieldValue(mcp(), "t1", "f1", null, {
      coerce: true,
    });

    expect(res).toEqual({
      error: "Severity is required and cannot be cleared",
      code: FIELD_REQUIRED_CODE,
    });
    expect(FIELD_REQUIRED_CODE).toBe("FIELD_REQUIRED");
    expect(h.deletes).toHaveLength(0);

    h.selectQueue.push([field({ required: true })]);
    expect(await deleteCustomFieldValue(mcp(), "t1", "f1")).toEqual({
      error: "Severity is required and cannot be cleared",
      code: FIELD_REQUIRED_CODE,
    });
  });

  it("null deletes the stored value, logs it cleared and refreshes", async () => {
    h.selectQueue.push([field()]);
    h.deleteReturning.push([{ id: "v1" }]);

    const res = await setCustomFieldValue(mcp(), "t1", "f1", null, {
      coerce: true,
    });

    expect(res).toMatchObject({
      ok: true,
      value: null,
      display: "",
      changed: true,
    });
    expect(h.deletes).toHaveLength(1);
    expect(h.deletes[0].returning).toBe(true);
    expect(h.writeActivityLog).toHaveBeenCalledExactlyOnceWith(
      "t1",
      "u1",
      "custom_field_value_cleared",
      { fieldId: "f1", fieldName: "Severity", source: "mcp" }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledOnce();
  });

  it("clearing a value that is not there changes nothing and logs nothing", async () => {
    h.selectQueue.push([field()]);
    h.deleteReturning.push([]);

    expect(await deleteCustomFieldValue(mcp(), "t1", "f1")).toEqual({
      ok: true,
      changed: false,
    });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("an MCP actor clears by slug without passing options", async () => {
    h.selectQueue.push([], [field()]);
    h.deleteReturning.push([{ id: "v1" }]);

    expect(await deleteCustomFieldValue(mcp(), "t1", "severity")).toEqual({
      ok: true,
      changed: true,
    });
  });
});

describe("the web path (coerce false)", () => {
  const web = () => webActor({ user: { id: "u1", name: "Una", email: "" } });

  it("resolves by id only, with the one select", async () => {
    h.selectQueue.push([], [field()]);

    expect(
      await setCustomFieldValue(web(), "t1", "severity", "o1", {
        coerce: false,
      })
    ).toEqual({ error: "Field not found" });
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(1);
  });

  it("keeps the raw value, always logs and reports a change", async () => {
    h.selectQueue.push([field()]);

    const res = await setCustomFieldValue(web(), "t1", "f1", "o1", {
      coerce: false,
    });

    expect(res).toMatchObject({ ok: true, value: "o1", changed: true });
    expect(upsertOf().returning).toBe(false);
    expect(upsertOf().conflict?.setWhere).toBeUndefined();
    expect(h.writeActivityLog).toHaveBeenCalledExactlyOnceWith(
      "t1",
      "u1",
      "custom_field_value_set",
      { fieldId: "f1", fieldName: "Severity" }
    );
  });

  it("does not coerce: a label is not an option id", async () => {
    h.selectQueue.push([field()]);

    expect(
      await setCustomFieldValue(web(), "t1", "f1", "High", { coerce: false })
    ).toMatchObject({ error: "Not a valid option for this field" });
    expect(h.upserts).toHaveLength(0);
  });

  it("a required field set to null says it is required", async () => {
    h.selectQueue.push([field({ required: true })]);

    expect(
      await setCustomFieldValue(web(), "t1", "f1", null, { coerce: false })
    ).toEqual({ error: "Severity is required" });
  });

  it("an optional field set to null stores the null as before", async () => {
    h.selectQueue.push([field()]);

    expect(
      await setCustomFieldValue(web(), "t1", "f1", null, { coerce: false })
    ).toMatchObject({ ok: true, value: null });
    expect(upsertOf().values).toMatchObject({ value: null });
    expect(h.deletes).toHaveLength(0);
  });

  it("clearing deletes, always logs and refreshes the settings path", async () => {
    h.selectQueue.push([field()]);

    expect(
      await deleteCustomFieldValue(web(), "t1", "f1", { coerce: false })
    ).toEqual({ ok: true, changed: true });
    expect(h.deletes[0].returning).toBe(false);
    expect(h.writeActivityLog).toHaveBeenCalledExactlyOnceWith(
      "t1",
      "u1",
      "custom_field_value_cleared",
      { fieldId: "f1", fieldName: "Severity" }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledExactlyOnceWith(
      "ws-1",
      ["/ws-1/sp-1/settings/custom-fields"],
      { taskId: "t1" }
    );
  });
});

describe("prepareCustomFieldValues", () => {
  const where = { workspaceId: "ws-1", spaceId: "sp-1", listId: "l1" };

  it("returns no values for no input without a query", async () => {
    expect(await prepareCustomFieldValues(mcp(), where, [])).toEqual({
      ok: true,
      values: [],
    });
    expect(vi.mocked(db.select)).not.toHaveBeenCalled();
  });

  it("resolves ids and slugs and coerces labels", async () => {
    h.selectQueue.push([
      field({ id: "f1" }),
      field({ id: "f2", slug: "estimate", type: "NUMBER", config: {} }),
    ]);

    const res = await prepareCustomFieldValues(mcp(), where, [
      { field: "f1", value: "low" },
      { field: "Estimate", value: 5 },
    ]);

    expect(res).toEqual({
      ok: true,
      values: [
        { fieldId: "f1", value: "o2" },
        { fieldId: "f2", value: 5 },
      ],
    });
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(1);
    expect(h.upserts).toHaveLength(0);
  });

  it("a web actor's values skip the MCP coercion: ISO instants and option ids pass as they are", async () => {
    h.selectQueue.push([
      field({ id: "f1" }),
      field({ id: "f2", slug: "due", type: "DATE", config: {} }),
    ]);

    const res = await prepareCustomFieldValues(
      webActor({ user: { id: "u1", email: "u@x.io" } }),
      where,
      [
        { field: "f1", value: "o2" },
        { field: "f2", value: "2026-12-31T09:30:00.000Z" },
      ]
    );

    expect(res).toEqual({
      ok: true,
      values: [
        { fieldId: "f1", value: "o2" },
        { fieldId: "f2", value: "2026-12-31T09:30:00.000Z" },
      ],
    });
  });

  it("a web actor does not get labels coerced to option ids", async () => {
    h.selectQueue.push([field({ id: "f1" })]);

    const res = await prepareCustomFieldValues(
      webActor({ user: { id: "u1", email: "u@x.io" } }),
      where,
      [{ field: "f1", value: "low" }]
    );

    expect(res).toMatchObject({ code: INVALID_FIELD_VALUE_CODE });
  });

  it("reads the fields that apply at the given location, archived ones included", async () => {
    h.selectQueue.push([field()]);

    await prepareCustomFieldValues(mcp(), where, [
      { field: "f1", value: "o1" },
    ]);

    const query = render(h.selectCalls[0].where);
    expect(query.params).toEqual(
      expect.arrayContaining(["ws-1", "sp-1", "l1"])
    );
    expect(query.sql).not.toContain("is_archived");
  });

  it("validates every value before any insert", async () => {
    h.selectQueue.push([
      field({ id: "f1" }),
      field({ id: "f2", slug: "estimate", type: "NUMBER", config: { max: 3 } }),
    ]);

    const res = await prepareCustomFieldValues(mcp(), where, [
      { field: "f1", value: "o1" },
      { field: "f2", value: 9 },
    ]);

    expect(res).toEqual({
      error: "Value must be at most 3",
      code: INVALID_FIELD_VALUE_CODE,
    });
    expect(h.upserts).toHaveLength(0);
    expect(vi.mocked(db.insert)).not.toHaveBeenCalled();
  });

  it("more than 50 values is refused", async () => {
    const input = Array.from({ length: 51 }, (_, i) => ({
      field: `f${i}`,
      value: "x",
    }));

    expect(await prepareCustomFieldValues(mcp(), where, input)).toEqual({
      error: "Pass at most 50 custom fields.",
    });
    expect(vi.mocked(db.select)).not.toHaveBeenCalled();
  });

  it("skips a null value at create", async () => {
    h.selectQueue.push([field()]);

    expect(
      await prepareCustomFieldValues(mcp(), where, [
        { field: "f1", value: null },
      ])
    ).toEqual({ ok: true, values: [] });
  });

  it("the same field by id and by slug is refused", async () => {
    h.selectQueue.push([field()]);

    const res = await prepareCustomFieldValues(mcp(), where, [
      { field: "f1", value: "o1" },
      { field: "severity", value: "o2" },
    ]);

    expect(res).toEqual({ error: DUPLICATE_FIELD_ERROR });
    expect(DUPLICATE_FIELD_ERROR).toBe(
      "Each custom field can be given only once."
    );
    expect(vi.mocked(db.insert)).not.toHaveBeenCalled();
  });

  it("the same field named twice with a null value is still refused", async () => {
    h.selectQueue.push([field()]);

    expect(
      await prepareCustomFieldValues(mcp(), where, [
        { field: "f1", value: null },
        { field: "f1", value: "o1" },
      ])
    ).toEqual({ error: DUPLICATE_FIELD_ERROR });
  });

  it("refuses an unknown, an archived and an ambiguous field", async () => {
    h.selectQueue.push([field()]);
    expect(
      await prepareCustomFieldValues(mcp(), where, [
        { field: "ghost", value: "o1" },
      ])
    ).toEqual({ error: "Field not found" });

    h.selectQueue.push([field({ isArchived: true })]);
    expect(
      await prepareCustomFieldValues(mcp(), where, [
        { field: "f1", value: "o1" },
      ])
    ).toEqual({ error: "This field is archived" });

    h.selectQueue.push([
      field({ id: "a" }),
      field({ id: "b", spaceId: "sp-1" }),
    ]);
    expect(
      await prepareCustomFieldValues(mcp(), where, [
        { field: "severity", value: "o1" },
      ])
    ).toEqual({ error: SLUG_AMBIGUOUS_ERROR });
  });

  it("works for a card with no list", async () => {
    h.selectQueue.push([field({ id: "f1", type: "TEXT", config: {} })]);

    expect(
      await prepareCustomFieldValues(
        mcp(),
        { workspaceId: "ws-1", spaceId: "sp-1", listId: null },
        [{ field: "f1", value: "hello" }]
      )
    ).toEqual({ ok: true, values: [{ fieldId: "f1", value: "hello" }] });
  });
});

describe("listApplicableFields", () => {
  it("lists a list's non-archived fields as views, for a viewer", async () => {
    authz.perms = { "ws-1/sp-1": "view" };
    h.selectQueue.push(
      [listRow({ listId: "l1", spaceId: "sp-1", workspaceId: "ws-1" })],
      [
        field(),
        field({
          id: "f2",
          name: "Estimate",
          slug: "estimate",
          type: "NUMBER",
          config: { min: 1, max: 8 },
          required: true,
          description: "Points",
        }),
        field({
          id: "f3",
          name: "Note",
          slug: "note",
          type: "TEXT",
          config: {},
        }),
      ]
    );

    const res = await listApplicableFields(mcp(), { listId: "l1" });

    expect(res).toEqual({
      ok: true,
      fields: [
        {
          id: "f1",
          slug: "severity",
          name: "Severity",
          type: "SINGLE_SELECT",
          required: false,
          description: null,
          options: [
            { id: "o1", label: "High" },
            { id: "o2", label: "Low" },
          ],
        },
        {
          id: "f2",
          slug: "estimate",
          name: "Estimate",
          type: "NUMBER",
          required: true,
          description: "Points",
          min: 1,
          max: 8,
        },
        {
          id: "f3",
          slug: "note",
          name: "Note",
          type: "TEXT",
          required: false,
          description: null,
        },
      ],
    });
    // Archived fields are left out in the query itself.
    expect(render(h.selectCalls[1].where).sql).toContain("is_archived");
  });

  it("resolves a task's location for a taskId", async () => {
    authz.perms = { "ws-1/sp-1": "view" };
    h.selectQueue.push([field()]);

    const res = await listApplicableFields(mcp(), { taskId: "t1" });

    expect(res).toMatchObject({ ok: true, fields: [{ id: "f1" }] });
    expect(render(h.selectCalls[0].where).params).toEqual(
      expect.arrayContaining(["ws-1", "sp-1", "l1"])
    );
  });

  it("answers not found for a list or task the actor cannot see", async () => {
    authz.memberships = {};
    authz.perms = {};
    h.selectQueue.push([
      listRow({ listId: "l1", spaceId: "sp-1", workspaceId: "ws-1" }),
    ]);

    expect(await listApplicableFields(mcp(), { listId: "l1" })).toEqual({
      error: "List not found",
    });
    expect(await listApplicableFields(mcp(), { taskId: "t1" })).toEqual({
      error: "Task not found",
    });
  });
});

describe("loadTaskCustomFields", () => {
  it("loadTaskCustomFields returns default values and display text", async () => {
    h.selectQueue.push(
      [
        field({ id: "f1", defaultValue: "o2" }),
        field({
          id: "f2",
          name: "Due",
          slug: "due",
          type: "DATE",
          config: {},
        }),
        field({
          id: "f3",
          name: "Owner",
          slug: "owner",
          type: "PERSON",
          config: {},
        }),
        field({
          id: "f4",
          name: "Labels",
          slug: "labels",
          type: "MULTI_SELECT",
          config: {
            options: [
              { id: "a", label: "Alpha" },
              { id: "b", label: "Beta" },
            ],
          },
        }),
        field({
          id: "f5",
          name: "Ok",
          slug: "ok",
          type: "CHECKBOX",
          config: {},
        }),
        field({
          id: "f6",
          name: "Note",
          slug: "note",
          type: "TEXT",
          config: {},
        }),
      ],
      [
        { fieldId: "f2", value: "2026-12-05T00:00:00.000Z" },
        { fieldId: "f3", value: "u2" },
        { fieldId: "f4", value: ["a", "b"] },
        { fieldId: "f5", value: false },
      ],
      [{ userId: "u2", name: "Uma", email: "uma@x.io" }]
    );

    const res = await loadTaskCustomFields(mcp(), ctx());

    expect(res).toEqual([
      {
        id: "f1",
        slug: "severity",
        name: "Severity",
        type: "SINGLE_SELECT",
        value: "o2",
        display: "Low",
      },
      {
        id: "f2",
        slug: "due",
        name: "Due",
        type: "DATE",
        value: "2026-12-05",
        display: "2026-12-05",
      },
      {
        id: "f3",
        slug: "owner",
        name: "Owner",
        type: "PERSON",
        value: "u2",
        display: "Uma",
      },
      {
        id: "f4",
        slug: "labels",
        name: "Labels",
        type: "MULTI_SELECT",
        value: ["a", "b"],
        display: "Alpha, Beta",
      },
      {
        id: "f5",
        slug: "ok",
        name: "Ok",
        type: "CHECKBOX",
        value: false,
        display: "No",
      },
      {
        id: "f6",
        slug: "note",
        name: "Note",
        type: "TEXT",
        value: null,
        display: "",
      },
    ]);
    // Fields, values, then one user select for the PERSON values.
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(3);
  });

  it("makes no user select without a PERSON value, and none for no fields", async () => {
    h.selectQueue.push([field()], [{ fieldId: "f1", value: "o1" }]);

    expect(await loadTaskCustomFields(mcp(), ctx())).toMatchObject([
      { id: "f1", value: "o1", display: "High" },
    ]);
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(2);

    vi.mocked(db.select).mockClear();
    h.selectQueue.push([]);
    expect(await loadTaskCustomFields(mcp(), ctx())).toEqual([]);
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(1);
  });
});
