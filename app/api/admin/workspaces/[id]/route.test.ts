import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getAdminSession: vi.fn(),
  audit: vi.fn(),
  enqueueEmail: vi.fn(),
  storageDelete: vi.fn(),
  selectQueue: [] as unknown[][],
  // One entry per select, in call order: its where clause and its join conditions.
  selects: [] as { where: unknown; joins: unknown[] }[],
  order: [] as string[],
}));

vi.mock("@/lib/admin-auth", () => ({ getAdminSession: h.getAdminSession }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/email", () => ({ enqueueEmail: h.enqueueEmail }));
vi.mock("@/lib/storage", () => ({ storage: { delete: h.storageDelete } }));
vi.mock("@/lib/db", () => {
  const select = () => {
    const rows = h.selectQueue.shift() ?? [];
    const record = { where: undefined as unknown, joins: [] as unknown[] };
    h.selects.push(record);
    const chain: Record<string, unknown> = {};
    for (const m of ["from", "limit"]) {
      chain[m] = () => chain;
    }
    chain.where = (clause: unknown) => {
      record.where = clause;
      return chain;
    };
    for (const m of ["leftJoin", "innerJoin"]) {
      chain[m] = (_table: unknown, on: unknown) => {
        record.joins.push(on);
        return chain;
      };
    }
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve);
    return chain;
  };
  return {
    db: {
      select: vi.fn(select),
      delete: vi.fn(() => ({
        where: async () => {
          h.order.push("delete-workspace");
        },
      })),
    },
  };
});

import { DELETE } from "./route";

const ctx = { params: Promise.resolve({ id: "ws-1" }) };
const request = (body: Record<string, unknown> | null = {}) =>
  new NextRequest("http://localhost/api/admin/workspaces/ws-1", {
    method: "DELETE",
    body: JSON.stringify(
      body === null ? null : { reason: "abuse", confirmName: "Acme", ...body }
    ),
  });

const render = (clause: unknown) => new PgDialect().sqlToQuery(clause as SQL);

// Select positions, matching the handler: workspace, creator, task files,
// channel files, agent images.
const TASK_FILES = 2;
const CHANNEL_FILES = 3;

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.selects.length = 0;
  h.order.length = 0;
  h.getAdminSession.mockResolvedValue({
    user: { id: "admin1", email: "admin@example.com" },
  });
  h.audit.mockResolvedValue(undefined);
  h.enqueueEmail.mockResolvedValue(undefined);
  h.storageDelete.mockImplementation(async (key: string) => {
    h.order.push(`storage:${key}`);
  });
});

// Selects, in order: the workspace, its creator, the files of its tasks
// (attachments and inline images), the files of its channel messages, then the
// agents' images.
function queueWorkspace(
  images: { image: string | null }[],
  files: { fileUrl: string }[] = [],
  name = "Acme",
  channelFiles: { fileUrl: string }[] = []
) {
  h.selectQueue.push(
    [{ id: "ws-1", name, createdBy: "u1" }],
    [{ email: "owner@example.com" }],
    files,
    channelFiles,
    images
  );
}

describe("DELETE /api/admin/workspaces/[id]", () => {
  it("refuses without an admin session", async () => {
    h.getAdminSession.mockResolvedValue(null);
    const res = await DELETE(request(), ctx);
    expect(res.status).toBe(403);
    expect(h.storageDelete).not.toHaveBeenCalled();
  });

  describe("name confirmation", () => {
    it.each([
      ["no name", undefined],
      ["a wrong name", "acme"],
      ["a name with a trailing space", "Acme "],
      ["an empty name", ""],
      ["a name that is not a string", 42],
    ])(
      "answers 400 and touches nothing for %s",
      async (_label, confirmName) => {
        queueWorkspace(
          [{ image: "avatars/agents/ag1/a.webp" }],
          [{ fileUrl: "attachments/a/1" }],
          "Acme",
          [{ fileUrl: "channels/a/1" }]
        );

        const res = await DELETE(request({ confirmName }), ctx);

        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({
          error: "Type the workspace name to confirm.",
        });
        expect(h.audit).not.toHaveBeenCalled();
        expect(h.storageDelete).not.toHaveBeenCalled();
        expect(h.enqueueEmail).not.toHaveBeenCalled();
        expect(h.order).toEqual([]);
      }
    );

    it("deletes when the exact name is sent", async () => {
      queueWorkspace([]);
      const res = await DELETE(request({ confirmName: "Acme" }), ctx);
      expect(res.status).toBe(200);
      expect(h.audit).toHaveBeenCalledTimes(1);
      expect(h.order).toEqual(["delete-workspace"]);
    });

    it("answers 404 for an unknown workspace before checking the name", async () => {
      h.selectQueue.push([]);
      const res = await DELETE(request({ confirmName: "whatever" }), ctx);
      expect(res.status).toBe(404);
    });
  });

  it("copes with a JSON null body", async () => {
    queueWorkspace([]);
    const res = await DELETE(request(null), ctx);
    expect(res.status).toBe(400);
    expect(h.storageDelete).not.toHaveBeenCalled();
  });

  it("deletes the agents' avatar files before the workspace rows", async () => {
    queueWorkspace([
      { image: "avatars/agents/ag1/a.webp" },
      { image: null },
      { image: "avatars/agents/ag2/b.webp" },
    ]);

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    expect(h.order).toEqual([
      "storage:avatars/agents/ag1/a.webp",
      "storage:avatars/agents/ag2/b.webp",
      "delete-workspace",
    ]);
  });

  it("deletes the task attachment and inline image files before the workspace rows", async () => {
    queueWorkspace(
      [{ image: "avatars/agents/ag1/a.webp" }],
      [
        { fileUrl: "attachments/ws-1/t1/u1/report.pdf" },
        { fileUrl: "attachments/ws-1/t2/u2/inline.png" },
      ]
    );

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    expect(h.order).toEqual([
      "storage:attachments/ws-1/t1/u1/report.pdf",
      "storage:attachments/ws-1/t2/u2/inline.png",
      "storage:avatars/agents/ag1/a.webp",
      "delete-workspace",
    ]);
  });

  it("deletes the channel message attachment files before the workspace rows", async () => {
    queueWorkspace(
      [{ image: "avatars/agents/ag1/a.webp" }],
      [{ fileUrl: "attachments/ws-1/t1/u1/report.pdf" }],
      "Acme",
      [
        { fileUrl: "channels/ws-1/c1/m1/notes.txt" },
        { fileUrl: "channels/ws-1/c2/m2/photo.png" },
      ]
    );

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    expect(h.order).toEqual([
      "storage:attachments/ws-1/t1/u1/report.pdf",
      "storage:channels/ws-1/c1/m1/notes.txt",
      "storage:channels/ws-1/c2/m2/photo.png",
      "storage:avatars/agents/ag1/a.webp",
      "delete-workspace",
    ]);
  });

  describe("when a stored file cannot be deleted", () => {
    const failing = [
      ["an agent avatar", [{ image: "avatars/agents/ag1/a.webp" }], [], []],
      ["a task file", [], [{ fileUrl: "attachments/a/1" }], []],
      ["a channel file", [], [], [{ fileUrl: "channels/a/1" }]],
    ] as const;

    it.each(failing)(
      "answers 502 and keeps the workspace rows for %s",
      async (_label, images, files, channelFiles) => {
        queueWorkspace([...images], [...files], "Acme", [...channelFiles]);
        h.storageDelete.mockRejectedValue(new Error("storage down"));

        const res = await DELETE(request(), ctx);

        expect(res.status).toBe(502);
        expect(await res.json()).toEqual({
          error: "Some files could not be deleted. Try again.",
        });
        expect(h.order).not.toContain("delete-workspace");
        expect(h.audit).not.toHaveBeenCalled();
        expect(h.enqueueEmail).not.toHaveBeenCalled();
      }
    );

    it("tries every file and fails once, so a retry can finish", async () => {
      queueWorkspace(
        [],
        [{ fileUrl: "attachments/a/1" }, { fileUrl: "attachments/a/2" }]
      );
      h.storageDelete.mockRejectedValueOnce(new Error("gone"));

      const res = await DELETE(request(), ctx);

      expect(res.status).toBe(502);
      expect(h.storageDelete).toHaveBeenCalledTimes(2);
    });

    it("counts a file that is already missing as deleted", async () => {
      queueWorkspace([], [{ fileUrl: "attachments/a/1" }]);
      h.storageDelete.mockRejectedValue(
        Object.assign(new Error("missing"), { code: "NotFound" })
      );

      const res = await DELETE(request(), ctx);

      expect(res.status).toBe(200);
      expect(h.order).toContain("delete-workspace");
    });

    it("counts a synchronous throw from storage as a failed delete", async () => {
      queueWorkspace([{ image: "avatars/agents/ag1/a.webp" }]);
      h.storageDelete.mockImplementation(() => {
        throw new Error("sync");
      });

      const res = await DELETE(request(), ctx);

      expect(res.status).toBe(502);
      expect(h.order).not.toContain("delete-workspace");
    });
  });

  it("deletes files in batches of about 50", async () => {
    const files = Array.from({ length: 120 }, (_, i) => ({
      fileUrl: `attachments/ws-1/t/${i}`,
    }));
    queueWorkspace([], files);
    let inFlight = 0;
    let peak = 0;
    h.storageDelete.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
    });

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    expect(h.storageDelete).toHaveBeenCalledTimes(120);
    expect(peak).toBeLessThanOrEqual(50);
  });

  describe("file selects are scoped to the workspace", () => {
    beforeEach(async () => {
      queueWorkspace([]);
      await DELETE(request(), ctx);
    });

    it("selects task files by the workspace id, trashed tasks included", () => {
      const where = render(h.selects[TASK_FILES].where);
      expect(where.params).toEqual(["ws-1"]);
      expect(where.sql).toContain('"task"."workspace_id"');
      // No soft-delete filter: files of trashed tasks must be swept too.
      expect(where.sql).not.toContain("deleted_at");
      const join = render(h.selects[TASK_FILES].joins[0]).sql;
      expect(join).toContain('"task_attachment"."task_id" = "task"."id"');
      expect(join).not.toContain("deleted_at");
    });

    it("selects channel files by the workspace id, including pending uploads", () => {
      const where = render(h.selects[CHANNEL_FILES].where);
      expect(where.sql).toContain('"channel"."workspace_id"');
      expect(where.sql).toContain('"channel_message_attachment"."file_url"');
      // The workspace id binds to the channel match and to the key prefix.
      expect(where.params).toEqual(["ws-1", "channels/ws-1/%"]);
    });
  });

  it("escapes the workspace name and the reason in the notice email", async () => {
    const name = `<img src=x onerror="alert(1)"> & Co`;
    queueWorkspace([], [], name);

    const res = await DELETE(
      request({ confirmName: name, reason: "<script>x</script>" }),
      ctx
    );

    expect(res.status).toBe(200);
    const mail = h.enqueueEmail.mock.calls[0][0] as {
      html: string;
      text: string;
    };
    expect(mail.html).not.toContain("<img");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; Co"
    );
    expect(mail.html).toContain("&lt;script&gt;x&lt;/script&gt;");
    // The plain-text part is not HTML and keeps the raw name.
    expect(mail.text).toContain(`<img src=x onerror="alert(1)"> & Co`);
  });

  it("touches no storage when no agent has an image", async () => {
    queueWorkspace([{ image: null }]);
    const res = await DELETE(request(), ctx);
    expect(res.status).toBe(200);
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.order).toEqual(["delete-workspace"]);
  });
});
