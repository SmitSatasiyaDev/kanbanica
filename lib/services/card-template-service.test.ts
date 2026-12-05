import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  fromTables: [] as unknown[],
  orderBys: [] as unknown[][],
  insertValues: [] as unknown[],
  conflicts: [] as unknown[],
  insertReturn: [] as unknown[][],
  deletes: [] as unknown[],
  resolveSpaceContext: vi.fn(),
  actorCheckSpaceAccess: vi.fn(),
  actorWorkspaceRole: vi.fn(),
  refreshWorkspace: vi.fn(),
}));

vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceMembership: vi.fn(),
  hasPermissionLevel: vi.fn(),
}));
vi.mock("@/lib/services/actor-access", () => ({
  actorCheckSpaceAccess: h.actorCheckSpaceAccess,
  actorWorkspaceRole: h.actorWorkspaceRole,
}));
vi.mock("@/lib/services/resource-context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/resource-context")>();
  return { ...actual, resolveSpaceContext: h.resolveSpaceContext };
});

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["leftJoin", "innerJoin", "where"]) {
    chain[m] = () => chain;
  }
  chain.from = (table: unknown) => {
    h.fromTables.push(table);
    return chain;
  };
  chain.orderBy = (...o: unknown[]) => {
    h.orderBys.push(o);
    return chain;
  };
  chain.limit = () => Promise.resolve(rows);
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(selectChain),
    insert: vi.fn(() => {
      const chain: Record<string, unknown> = {};
      chain.values = (v: unknown) => {
        h.insertValues.push(v);
        return chain;
      };
      chain.onConflictDoUpdate = (c: unknown) => {
        h.conflicts.push(c);
        return chain;
      };
      chain.returning = () => Promise.resolve(h.insertReturn.shift() ?? []);
      return chain;
    }),
    delete: vi.fn(() => {
      const chain: Record<string, unknown> = {};
      chain.where = (w: unknown) => {
        h.deletes.push(w);
        return Promise.resolve();
      };
      return chain;
    }),
  },
}));

import { taskTemplate } from "@/db/schema";
import {
  applyCardTemplate,
  deleteCardTemplate,
  listCardTemplates,
  saveCardTemplate,
} from "@/lib/services/card-template-service";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

const web: Actor = {
  userId: "u1",
  name: "Dana",
  email: "d@x.io",
  source: "web",
  scope: "write",
  workspaceId: null,
};
const mcp: Actor = { ...web, source: "mcp", tokenId: "tok" };

const text = (value: string) => ({ type: "text", text: value });
const heading = (value: string) => ({
  type: "heading",
  attrs: { level: 2 },
  content: [text(value)],
});
const para = (value: string) => ({
  type: "paragraph",
  content: [text(value)],
});
const body = {
  type: "doc",
  content: [heading("Steps"), para("Describe the steps"), heading("Goal")],
};

const baseSave = {
  workspaceId: "ws-1",
  projectId: "sp-1" as string | null,
  type: "bug" as const,
  name: "Bug report",
  body,
  requiredSections: ["Steps"],
  requiredFields: ["priority"],
  enforce: true,
};

const row = (over: Record<string, unknown> = {}) => ({
  id: "tpl-1",
  spaceId: null,
  type: "bug",
  name: "Bug report",
  body,
  requiredSections: [],
  requiredFields: [],
  enforce: false,
  updatedAt: new Date("2026-12-05T10:00:00.000Z"),
  ...over,
});

const saved = (over: Record<string, unknown> = {}) =>
  row({ spaceId: "sp-1", requiredFields: ["priority"], ...over });

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.fromTables.length = 0;
  h.orderBys.length = 0;
  h.insertValues.length = 0;
  h.conflicts.length = 0;
  h.insertReturn.length = 0;
  h.deletes.length = 0;
  h.resolveSpaceContext.mockResolvedValue({
    spaceId: "sp-1",
    workspaceId: "ws-1",
    isArchived: false,
    isPrivate: false,
  });
  h.actorCheckSpaceAccess.mockResolvedValue("ok");
  h.actorWorkspaceRole.mockResolvedValue("ADMIN");
});

describe("listCardTemplates", () => {
  it("the project template wins", async () => {
    h.selectQueue.push([
      row({ id: "w-bug", spaceId: null, type: "bug", name: "Workspace bug" }),
      row({ id: "p-bug", spaceId: "sp-1", type: "bug", name: "Project bug" }),
      row({
        id: "w-task",
        spaceId: null,
        type: "task",
        name: "Workspace task",
      }),
    ]);
    const res = await listCardTemplates(web, { projectId: "sp-1" });
    // The workspace comes from the project's own row, for callers that read
    // more of it (the MCP tool names the required custom fields).
    expect(res).toMatchObject({ ok: true, workspaceId: "ws-1" });
    if (!("templates" in res)) {
      throw new Error("expected templates");
    }
    expect(res.templates.map((t) => [t.id, t.scope, t.type]).sort()).toEqual([
      ["p-bug", "project", "bug"],
      ["w-task", "workspace", "task"],
    ]);
    expect(h.actorCheckSpaceAccess).toHaveBeenCalledWith(
      web,
      "ws-1",
      "sp-1",
      "view"
    );
  });

  it("a workspace listing needs Owner or Admin and returns workspace rows", async () => {
    h.selectQueue.push([row({ id: "w1" })]);
    const res = await listCardTemplates(web, { workspaceId: "ws-1" });
    expect(res).toMatchObject({
      ok: true,
      workspaceId: "ws-1",
      templates: [
        { id: "w1", scope: "workspace", updatedAt: expect.any(String) },
      ],
    });

    h.actorWorkspaceRole.mockResolvedValue("MEMBER");
    expect(await listCardTemplates(web, { workspaceId: "ws-1" })).toEqual({
      error: "Forbidden",
    });
    h.actorWorkspaceRole.mockResolvedValue(null);
    expect(await listCardTemplates(web, { workspaceId: "ws-1" })).toEqual({
      error: "Forbidden",
    });
  });

  it("a scope that is not an object, or an id that is not a string, gets a clean error before any lookup", async () => {
    for (const bad of [null, undefined, "ws-1", 7, [], {}]) {
      expect(await listCardTemplates(web, bad as never)).toEqual({
        error: "Workspace not found",
      });
    }
    expect(await listCardTemplates(web, { workspaceId: 7 } as never)).toEqual({
      error: "Workspace not found",
    });
    for (const bad of [null, 7, {}]) {
      expect(await listCardTemplates(web, { projectId: bad } as never)).toEqual(
        { error: "Project not found" }
      );
    }
    expect(h.resolveSpaceContext).not.toHaveBeenCalled();
    expect(h.actorWorkspaceRole).not.toHaveBeenCalled();
    expect(h.fromTables).toHaveLength(0);
  });

  it("a project the actor can't see is not found", async () => {
    h.actorCheckSpaceAccess.mockResolvedValue("not_found");
    expect(await listCardTemplates(web, { projectId: "sp-1" })).toEqual({
      error: "Project not found",
    });
    expect(h.selectQueue).toHaveLength(0);
  });

  it("marks a template stale when a required custom field is gone, archived or not applicable", async () => {
    h.selectQueue.push(
      [
        row({ id: "ok", type: "task", requiredFields: ["customField:f-ok"] }),
        row({ id: "gone", type: "bug", requiredFields: ["customField:f-x"] }),
        row({
          id: "arch",
          type: "chore",
          requiredFields: ["customField:f-arch"],
        }),
        row({
          id: "list",
          type: "spike",
          requiredFields: ["customField:f-list"],
        }),
        row({
          id: "other",
          type: "epic",
          requiredFields: ["customField:f-other-space"],
        }),
        row({ id: "plain", type: "feature", requiredFields: ["priority"] }),
      ],
      [
        { id: "f-ok", spaceId: null, listId: null, isArchived: false },
        { id: "f-arch", spaceId: null, listId: null, isArchived: true },
        { id: "f-list", spaceId: null, listId: "l1", isArchived: false },
        {
          id: "f-other-space",
          spaceId: "sp-9",
          listId: null,
          isArchived: false,
        },
      ]
    );
    const res = await listCardTemplates(web, { workspaceId: "ws-1" });
    if (!("templates" in res)) {
      throw new Error("expected templates");
    }
    expect(
      Object.fromEntries(res.templates.map((t) => [t.id, t.stale]))
    ).toEqual({
      ok: false,
      gone: true,
      arch: true,
      list: true,
      other: true,
      plain: false,
    });
  });
});

describe("saveCardTemplate", () => {
  it("a required section without a heading in the body is refused", async () => {
    const res = await saveCardTemplate(web, {
      ...baseSave,
      requiredSections: ["Steps", "Missing heading"],
    });
    expect(res).toEqual({
      error:
        "Every required section needs a heading with that text in the template.",
    });
    expect(h.insertValues).toHaveLength(0);
  });

  it("a required section matches its heading case-insensitively", async () => {
    h.insertReturn.push([saved({ requiredSections: ["steps"] })]);
    const res = await saveCardTemplate(web, {
      ...baseSave,
      requiredSections: ["  steps "],
    });
    expect(res).toMatchObject({ ok: true });
    expect(h.insertValues[0]).toMatchObject({ requiredSections: ["steps"] });
  });

  it("saves what the description editor really emits, without the attributes a link or list may not carry", async () => {
    const editorBody = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { textAlign: null, level: 2 },
          content: [text("Steps")],
        },
        {
          type: "paragraph",
          attrs: { textAlign: "center" },
          content: [
            {
              type: "text",
              text: "docs",
              marks: [
                {
                  type: "link",
                  attrs: {
                    href: "https://example.test",
                    target: "_blank",
                    rel: "noopener noreferrer nofollow",
                    class: "text-primary underline",
                  },
                },
              ],
            },
          ],
        },
        {
          type: "orderedList",
          attrs: { start: 1, type: null },
          content: [{ type: "listItem", content: [para("one")] }],
        },
      ],
    };
    h.insertReturn.push([saved()]);
    const res = await saveCardTemplate(web, { ...baseSave, body: editorBody });
    expect(res).toMatchObject({ ok: true });
    const stored = JSON.stringify(
      (h.insertValues[0] as { body: unknown }).body
    );
    expect(stored).not.toContain("target");
    expect(stored).not.toContain("class");
    expect(stored).not.toContain('"type":null');
    expect(stored).toContain('"textAlign":"center"');
  });

  it("a crafted attribute is still refused after the clean", async () => {
    const res = await saveCardTemplate(web, {
      ...baseSave,
      body: {
        type: "doc",
        content: [
          heading("Steps"),
          { type: "paragraph", attrs: { class: "fixed inset-0" } },
        ],
      },
    });
    expect(res).toEqual({ error: "The template body is not valid." });
    expect(h.insertValues).toHaveLength(0);
  });

  it("a document nested far past the limit is refused without throwing", async () => {
    let inner: unknown = para("deep");
    for (let i = 0; i < 1500; i++) {
      inner = { type: "blockquote", content: [inner] };
    }
    const res = await saveCardTemplate(web, {
      ...baseSave,
      requiredSections: [],
      body: { type: "doc", content: [heading("Steps"), inner] },
    });
    expect(res).toEqual({ error: "The template body is not valid." });
    expect(h.insertValues).toHaveLength(0);
  });

  it("a body that cannot be serialized is refused without throwing", async () => {
    const loop: Record<string, unknown> = { type: "doc" };
    loop.content = [loop];
    const res = await saveCardTemplate(web, {
      ...baseSave,
      requiredSections: [],
      body: loop,
    });
    expect(res).toEqual({ error: "The template body is not valid." });
  });

  it("a list-scoped custom field is refused", async () => {
    h.selectQueue.push([
      {
        id: "f1",
        workspaceId: "ws-1",
        spaceId: null,
        listId: "l1",
        isArchived: false,
      },
    ]);
    const res = await saveCardTemplate(web, {
      ...baseSave,
      requiredFields: ["priority", "customField:f1"],
    });
    expect(res).toEqual({ error: "That custom field doesn't apply here." });
    expect(h.insertValues).toHaveLength(0);
  });

  it("a custom field of another project or an archived one is refused, a project one is accepted", async () => {
    h.selectQueue.push([
      {
        id: "f1",
        workspaceId: "ws-1",
        spaceId: "sp-9",
        listId: null,
        isArchived: false,
      },
    ]);
    expect(
      await saveCardTemplate(web, {
        ...baseSave,
        requiredFields: ["customField:f1"],
      })
    ).toEqual({ error: "That custom field doesn't apply here." });

    h.selectQueue.push([
      {
        id: "f1",
        workspaceId: "ws-1",
        spaceId: null,
        listId: null,
        isArchived: true,
      },
    ]);
    expect(
      await saveCardTemplate(web, {
        ...baseSave,
        requiredFields: ["customField:f1"],
      })
    ).toEqual({ error: "That custom field doesn't apply here." });

    h.selectQueue.push([
      {
        id: "f1",
        workspaceId: "ws-1",
        spaceId: "sp-1",
        listId: null,
        isArchived: false,
      },
    ]);
    h.insertReturn.push([saved({ requiredFields: ["customField:f1"] })]);
    expect(
      await saveCardTemplate(web, {
        ...baseSave,
        requiredFields: ["customField:f1"],
      })
    ).toMatchObject({ ok: true });
  });

  it("a workspace template only takes workspace-wide fields", async () => {
    h.selectQueue.push([
      {
        id: "f1",
        workspaceId: "ws-1",
        spaceId: "sp-1",
        listId: null,
        isArchived: false,
      },
    ]);
    expect(
      await saveCardTemplate(web, {
        ...baseSave,
        projectId: null,
        requiredFields: ["customField:f1"],
      })
    ).toEqual({ error: "That custom field doesn't apply here." });
  });

  it("Full Access for project, Owner/Admin for workspace", async () => {
    h.insertReturn.push([saved()], [row()]);

    await saveCardTemplate(web, baseSave);
    expect(h.actorCheckSpaceAccess).toHaveBeenCalledWith(
      web,
      "ws-1",
      "sp-1",
      "full_access"
    );

    h.actorCheckSpaceAccess.mockResolvedValue("forbidden");
    expect(await saveCardTemplate(web, baseSave)).toEqual({
      error: "Forbidden",
    });
    h.actorCheckSpaceAccess.mockResolvedValue("not_found");
    expect(await saveCardTemplate(web, baseSave)).toEqual({
      error: "Project not found",
    });

    const workspaceInput = { ...baseSave, projectId: null };
    expect(await saveCardTemplate(web, workspaceInput)).toMatchObject({
      ok: true,
    });
    expect(h.actorWorkspaceRole).toHaveBeenCalledWith(web, "ws-1");

    h.actorWorkspaceRole.mockResolvedValue("MEMBER");
    expect(await saveCardTemplate(web, workspaceInput)).toEqual({
      error: "Forbidden",
    });
    h.actorWorkspaceRole.mockResolvedValue("OWNER");
    h.insertReturn.push([row()]);
    expect(await saveCardTemplate(web, workspaceInput)).toMatchObject({
      ok: true,
    });
  });

  it("a project from another workspace is not found", async () => {
    h.resolveSpaceContext.mockResolvedValue({
      spaceId: "sp-1",
      workspaceId: "ws-other",
      isArchived: false,
      isPrivate: false,
    });
    expect(await saveCardTemplate(web, baseSave)).toEqual({
      error: "Project not found",
    });
  });

  it("an MCP actor can't write", async () => {
    expect(await saveCardTemplate(mcp, baseSave)).toEqual({
      error: "Forbidden",
    });
    expect(await deleteCardTemplate(mcp, "tpl-1")).toEqual({
      error: "Forbidden",
    });
    expect(h.insertValues).toHaveLength(0);
    expect(h.deletes).toHaveLength(0);
    expect(h.resolveSpaceContext).not.toHaveBeenCalled();
    expect(h.actorWorkspaceRole).not.toHaveBeenCalled();
  });

  it("rejects mention, image and file nodes anywhere in the body", async () => {
    const withNode = (node: unknown) => ({
      type: "doc",
      content: [
        heading("Steps"),
        {
          type: "bulletList",
          content: [{ type: "listItem", content: [node] }],
        },
      ],
    });
    const nodes = [
      {
        type: "paragraph",
        content: [{ type: "mention", attrs: { id: "u9", label: "Eve" } }],
      },
      { type: "noteImage", attrs: { fileKey: "attachments/x/y.png" } },
      { type: "noteFile", attrs: { fileKey: "attachments/x/y.pdf" } },
    ];
    const results = await Promise.all(
      nodes.map((node) =>
        saveCardTemplate(web, { ...baseSave, body: withNode(node) })
      )
    );
    for (const res of results) {
      expect(res).toEqual({ error: "The template body is not valid." });
    }
    expect(h.insertValues).toHaveLength(0);
  });

  it("rejects a body that is not a document or is over 100000 characters", async () => {
    expect(
      await saveCardTemplate(web, {
        ...baseSave,
        body: { type: "paragraph" },
        requiredSections: [],
      })
    ).toEqual({ error: "The template body is not valid." });
    const long = {
      type: "doc",
      content: Array.from({ length: 400 }, () => para("x".repeat(300))),
    };
    expect(
      await saveCardTemplate(web, {
        ...baseSave,
        body: long,
        requiredSections: [],
      })
    ).toEqual({ error: "The template body is not valid." });
  });

  it("a crafted call with the wrong shapes gets an error, not an exception", async () => {
    const call = (over: Record<string, unknown>) =>
      saveCardTemplate(web, { ...baseSave, ...over } as never);
    expect(await call({ name: 7 })).toEqual({
      error: "Template names are 1 to 80 characters.",
    });
    expect(await call({ name: null })).toEqual({
      error: "Template names are 1 to 80 characters.",
    });
    const sectionsError = {
      error: "Required sections are 1 to 200 characters each, at most 20.",
    };
    expect(await call({ requiredSections: "Steps" })).toEqual(sectionsError);
    expect(await call({ requiredSections: [7] })).toEqual(sectionsError);
    expect(await call({ requiredSections: undefined })).toEqual(sectionsError);
    expect(await call({ requiredFields: "priority" })).toEqual({
      error: "Unknown required field.",
    });
    expect(await call({ requiredFields: [{}] })).toEqual({
      error: "Unknown required field.",
    });
    const badBodies = await Promise.all(
      ["text", 5, [], true].map((bad) =>
        call({ body: bad, requiredSections: [] })
      )
    );
    for (const res of badBodies) {
      expect(res).toEqual({ error: "The template body is not valid." });
    }
    expect(await call({ type: 7 })).toEqual({ error: "Unknown task type." });
    expect(h.insertValues).toHaveLength(0);
  });

  it("input that is not an object, or ids that are not strings, get a clean error before any lookup", async () => {
    for (const bad of [null, undefined, "x", 7, []]) {
      expect(await saveCardTemplate(web, bad as never)).toEqual({
        error: "Workspace not found",
      });
    }
    for (const bad of [null, undefined, 7, {}, ["ws-1"]]) {
      expect(
        await saveCardTemplate(web, { ...baseSave, workspaceId: bad } as never)
      ).toEqual({ error: "Workspace not found" });
    }
    for (const bad of [undefined, 7, {}, ["sp-1"]]) {
      expect(
        await saveCardTemplate(web, { ...baseSave, projectId: bad } as never)
      ).toEqual({ error: "Project not found" });
    }
    expect(h.resolveSpaceContext).not.toHaveBeenCalled();
    expect(h.actorWorkspaceRole).not.toHaveBeenCalled();
    expect(h.insertValues).toHaveLength(0);
  });

  it("checks the name, the sections list, the type and the field keys", async () => {
    expect(await saveCardTemplate(web, { ...baseSave, name: "  " })).toEqual({
      error: "Template names are 1 to 80 characters.",
    });
    expect(
      await saveCardTemplate(web, { ...baseSave, name: "x".repeat(81) })
    ).toEqual({ error: "Template names are 1 to 80 characters." });
    expect(
      await saveCardTemplate(web, {
        ...baseSave,
        requiredSections: ["x".repeat(201)],
      })
    ).toEqual({
      error: "Required sections are 1 to 200 characters each, at most 20.",
    });
    expect(
      await saveCardTemplate(web, {
        ...baseSave,
        requiredSections: Array.from({ length: 21 }, (_, i) => `S${i}`),
      })
    ).toEqual({
      error: "Required sections are 1 to 200 characters each, at most 20.",
    });
    expect(
      await saveCardTemplate(web, {
        ...baseSave,
        requiredFields: ["severity"],
      })
    ).toEqual({ error: "Unknown required field." });
    expect(
      await saveCardTemplate(web, {
        ...baseSave,
        type: "story" as never,
      })
    ).toEqual({ error: "Unknown task type." });
  });

  it("upserts on the scope's unique index and keeps the creator", async () => {
    h.insertReturn.push([saved({ requiredFields: ["priority", "tags"] })]);
    const res = await saveCardTemplate(web, {
      ...baseSave,
      name: "  Bug report ",
      requiredFields: ["tags", "priority", "tags"],
    });
    expect(res).toMatchObject({
      ok: true,
      template: {
        id: "tpl-1",
        scope: "project",
        type: "bug",
        enforce: false,
        stale: false,
        updatedAt: "2026-12-05T10:00:00.000Z",
      },
    });
    expect(h.insertValues[0]).toMatchObject({
      workspaceId: "ws-1",
      spaceId: "sp-1",
      type: "bug",
      name: "Bug report",
      requiredSections: ["Steps"],
      // Built-in keys in their fixed order, without repeats.
      requiredFields: ["priority", "tags"],
      enforce: true,
      createdBy: "u1",
    });
    const conflict = h.conflicts[0] as {
      target: unknown[];
      targetWhere: unknown;
      set: Record<string, unknown>;
    };
    expect(conflict.target).toEqual([taskTemplate.spaceId, taskTemplate.type]);
    expect(render(conflict.targetWhere).sql).toContain(
      '"space_id" is not null'
    );
    expect(conflict.set).not.toHaveProperty("createdBy");
    expect(conflict.set).toHaveProperty("updatedAt");

    h.insertReturn.push([row()]);
    await saveCardTemplate(web, { ...baseSave, projectId: null });
    const wsConflict = h.conflicts[1] as {
      target: unknown[];
      targetWhere: unknown;
    };
    expect(wsConflict.target).toEqual([
      taskTemplate.workspaceId,
      taskTemplate.type,
    ]);
    expect(render(wsConflict.targetWhere).sql).toContain('"space_id" is null');
  });

  it("refreshes the settings page of the scope", async () => {
    h.insertReturn.push([saved()], [row()]);
    await saveCardTemplate(web, baseSave);
    expect(h.refreshWorkspace).toHaveBeenLastCalledWith("ws-1", [
      "/ws-1/sp-1/settings/card-templates",
    ]);
    await saveCardTemplate(web, { ...baseSave, projectId: null });
    expect(h.refreshWorkspace).toHaveBeenLastCalledWith("ws-1", [
      "/ws-1/settings/card-templates",
    ]);
  });
});

describe("deleteCardTemplate", () => {
  it("delete removes it and refreshes", async () => {
    h.selectQueue.push([{ id: "tpl-1", workspaceId: "ws-1", spaceId: "sp-1" }]);
    expect(await deleteCardTemplate(web, "tpl-1")).toEqual({ ok: true });
    expect(h.deletes).toHaveLength(1);
    expect(h.actorCheckSpaceAccess).toHaveBeenCalledWith(
      web,
      "ws-1",
      "sp-1",
      "full_access"
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1", [
      "/ws-1/sp-1/settings/card-templates",
    ]);

    h.selectQueue.push([{ id: "tpl-2", workspaceId: "ws-1", spaceId: null }]);
    expect(await deleteCardTemplate(web, "tpl-2")).toEqual({ ok: true });
    expect(h.refreshWorkspace).toHaveBeenLastCalledWith("ws-1", [
      "/ws-1/settings/card-templates",
    ]);
  });

  it("a template id that is not a string reads as a missing template, without a query", async () => {
    for (const bad of [null, undefined, 7, {}, ["tpl-1"]]) {
      expect(await deleteCardTemplate(web, bad as never)).toEqual({
        error: "Template not found",
      });
    }
    expect(h.fromTables).toHaveLength(0);
    expect(h.deletes).toHaveLength(0);
  });

  it("a workspace the actor can't use reads as a missing template", async () => {
    h.selectQueue.push([{ id: "tpl-2", workspaceId: "ws-1", spaceId: null }]);
    expect(
      await deleteCardTemplate({ ...web, workspaceId: "ws-other" }, "tpl-2")
    ).toEqual({ error: "Template not found" });
    expect(h.deletes).toHaveLength(0);
  });

  it("a missing template, or one the actor may not change, deletes nothing", async () => {
    expect(await deleteCardTemplate(web, "nope")).toEqual({
      error: "Template not found",
    });

    h.selectQueue.push([{ id: "tpl-1", workspaceId: "ws-1", spaceId: "sp-1" }]);
    h.actorCheckSpaceAccess.mockResolvedValue("forbidden");
    expect(await deleteCardTemplate(web, "tpl-1")).toEqual({
      error: "Forbidden",
    });

    h.selectQueue.push([{ id: "tpl-1", workspaceId: "ws-1", spaceId: "sp-1" }]);
    h.actorCheckSpaceAccess.mockResolvedValue("not_found");
    expect(await deleteCardTemplate(web, "tpl-1")).toEqual({
      error: "Template not found",
    });

    h.selectQueue.push([{ id: "tpl-2", workspaceId: "ws-1", spaceId: null }]);
    h.actorWorkspaceRole.mockResolvedValue("MEMBER");
    expect(await deleteCardTemplate(web, "tpl-2")).toEqual({
      error: "Forbidden",
    });

    expect(h.deletes).toHaveLength(0);
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });
});

describe("applyCardTemplate", () => {
  const input = {
    workspaceId: "ws-1",
    spaceId: "sp-1",
    type: "bug" as const,
    description: undefined as unknown,
    priority: "NONE" as const,
    dueDateEnd: null,
    assigneeIds: [] as string[],
    tagIds: [] as string[],
    fieldValues: [] as { fieldId: string; value: unknown }[],
  };

  it("runs one select, project template first", async () => {
    await applyCardTemplate(input);
    expect(h.fromTables).toEqual([taskTemplate]);
    expect(render(h.orderBys[0][0]).sql).toContain('"space_id" is null');
  });

  it("no template changes nothing", async () => {
    const description = { type: "doc", content: [para("x")] };
    expect(await applyCardTemplate({ ...input, description })).toEqual({
      ok: true,
      description,
    });
  });

  it("a template with no body leaves the description alone", async () => {
    h.selectQueue.push([
      { body: null, requiredSections: [], requiredFields: [], enforce: false },
    ]);
    expect(await applyCardTemplate(input)).toEqual({
      ok: true,
      description: undefined,
    });
  });

  it("ignores an unenforced template's requirements", async () => {
    h.selectQueue.push([
      {
        body,
        requiredSections: ["Steps"],
        requiredFields: ["priority"],
        enforce: false,
      },
    ]);
    expect(await applyCardTemplate(input)).toEqual({
      ok: true,
      description: body,
    });
    expect(h.fromTables).toEqual([taskTemplate]);
  });

  it("ignores a required custom field that is gone, archived or no longer applies", async () => {
    h.selectQueue.push(
      [
        {
          body: null,
          requiredSections: [],
          requiredFields: [
            "customField:f-gone",
            "customField:f-arch",
            "customField:f-list",
            "customField:f-other",
            "customField:f-live",
          ],
          enforce: true,
        },
      ],
      [
        {
          id: "f-arch",
          name: "Arch",
          defaultValue: null,
          spaceId: null,
          listId: null,
          isArchived: true,
        },
        {
          id: "f-list",
          name: "List",
          defaultValue: null,
          spaceId: null,
          listId: "l1",
          isArchived: false,
        },
        {
          id: "f-other",
          name: "Other",
          defaultValue: null,
          spaceId: "sp-9",
          listId: null,
          isArchived: false,
        },
        {
          id: "f-live",
          name: "Severity",
          defaultValue: null,
          spaceId: "sp-1",
          listId: null,
          isArchived: false,
        },
      ]
    );
    expect(await applyCardTemplate(input)).toEqual({
      error: "This card type's template needs more: see missing.",
      code: "TEMPLATE_REQUIREMENTS",
      missing: [{ kind: "customField", id: "f-live", name: "Severity" }],
    });
    expect(h.fromTables).toHaveLength(2);
  });

  it("a given value or a non-null default meets a required custom field", async () => {
    h.selectQueue.push(
      [
        {
          body: null,
          requiredSections: [],
          requiredFields: ["customField:a", "customField:b", "customField:c"],
          enforce: true,
        },
      ],
      [
        {
          id: "a",
          name: "A",
          defaultValue: null,
          spaceId: null,
          listId: null,
          isArchived: false,
        },
        {
          id: "b",
          name: "B",
          defaultValue: "x",
          spaceId: null,
          listId: null,
          isArchived: false,
        },
        {
          id: "c",
          name: "C",
          defaultValue: null,
          spaceId: null,
          listId: null,
          isArchived: false,
        },
      ]
    );
    expect(
      await applyCardTemplate({
        ...input,
        fieldValues: [{ fieldId: "a", value: 3 }],
      })
    ).toEqual({
      error: "This card type's template needs more: see missing.",
      code: "TEMPLATE_REQUIREMENTS",
      missing: [{ kind: "customField", id: "c", name: "C" }],
    });
  });
});
