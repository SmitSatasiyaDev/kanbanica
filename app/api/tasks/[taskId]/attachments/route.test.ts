import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: null as null | { user: { id: string } },
  canAccess: true,
  taskRow: null as null | Record<string, unknown>,
  attachmentRows: [] as Record<string, unknown>[],
  wheres: [] as unknown[],
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn(async () => h.session) } },
}));
vi.mock("@/lib/permissions", () => ({
  canAccessSpace: vi.fn(async () => h.canAccess),
  getWorkspaceMembership: vi.fn(async () => null),
}));
vi.mock("@/lib/storage", () => ({
  MAX_FILE_SIZE: 10 * 1024 * 1024,
  storage: { url: vi.fn(async (key: string) => `/f/${key}`) },
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn(() => ({ ok: true })) }));
vi.mock("@/lib/services/attachment-service", () => ({
  checkUploadAccess: vi.fn(),
  uploadAttachment: vi.fn(),
}));

// The first select resolves the task (…limit(1)); the second lists the
// attachments (awaited after where). Both record their where clause.
vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => {
      const chain: Record<string, unknown> = {};
      for (const m of ["from", "innerJoin", "leftJoin", "orderBy"]) {
        chain[m] = () => chain;
      }
      chain.where = (clause: unknown) => {
        h.wheres.push(clause);
        return chain;
      };
      chain.limit = () => Promise.resolve(h.taskRow ? [h.taskRow] : []);
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(h.attachmentRows).then(resolve);
      return chain;
    }),
  },
}));

import { GET } from "@/app/api/tasks/[taskId]/attachments/route";

const dialect = new PgDialect();

beforeEach(() => {
  h.session = { user: { id: "u1" } };
  h.canAccess = true;
  h.taskRow = {
    workspaceId: "ws-1",
    listId: "l1",
    spaceId: "sp-1",
    title: "Task",
  };
  h.attachmentRows = [];
  h.wheres.length = 0;
});

const call = () =>
  GET(new Request("http://x/api/tasks/t1/attachments") as never, {
    params: Promise.resolve({ taskId: "t1" }),
  });

describe("GET /api/tasks/:taskId/attachments", () => {
  it("401 without a session", async () => {
    h.session = null;
    expect((await call()).status).toBe(401);
  });

  it("omits the attachments of a deleted comment in the query", async () => {
    const res = await call();
    expect(res.status).toBe(200);

    // wheres[0] is the task lookup, wheres[1] the attachment listing.
    expect(h.wheres).toHaveLength(2);
    const { sql, params } = dialect.sqlToQuery(h.wheres[1] as never);
    expect(sql).toContain('"task_attachment"."task_id" = $1');
    expect(sql).toContain('"task_attachment"."comment_id" is null');
    expect(sql).toContain('"comment"."is_deleted" = $2');
    expect(params).toEqual(["t1", false]);
  });

  it("returns the rows the query gives, with serving URLs", async () => {
    h.attachmentRows = [
      {
        attachment: {
          id: "a1",
          taskId: "t1",
          commentId: null,
          uploadedBy: "u1",
          fileName: "x.png",
          fileSize: 3,
          mimeType: "image/png",
          isInline: false,
          fileUrl: "attachments/ws-1/t1/a1/x.png",
          createdAt: new Date("2026-01-01T00:00:00Z"),
        },
      },
    ];
    const res = await call();
    const body = await res.json();
    expect(body.attachments).toEqual([
      expect.objectContaining({
        id: "a1",
        url: "/f/attachments/ws-1/t1/a1/x.png",
      }),
    ]);
  });
});
