import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getAdminSession: vi.fn(),
  audit: vi.fn(),
  enqueueEmail: vi.fn(),
  storageDelete: vi.fn(),
  selectQueue: [] as unknown[][],
  order: [] as string[],
  // A copy of `order` for each delete of unsent upload rows.
  orderAtUnsentDelete: [] as string[][],
  // Each status update: the status written and a copy of `order` at that time.
  statusSets: [] as { order: string[]; status: unknown }[],
  // How many unsent-upload deletes had run when each audit call was made.
  unsentDeletesAtAudit: [] as number[],
}));

vi.mock("@/lib/admin-auth", () => ({ getAdminSession: h.getAdminSession }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/email", () => ({ enqueueEmail: h.enqueueEmail }));
vi.mock("@/lib/storage", () => ({ storage: { delete: h.storageDelete } }));
vi.mock("@/lib/db", async () => {
  const { workspace } = await import("@/db/schema");
  const select = () => {
    const rows = h.selectQueue.shift() ?? [];
    const chain: Record<string, unknown> = {};
    for (const m of ["from", "where", "limit", "leftJoin", "innerJoin"]) {
      chain[m] = () => chain;
    }
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve);
    return chain;
  };
  return {
    db: {
      select: vi.fn(select),
      update: vi.fn(() => ({
        set: (values: Record<string, unknown>) => ({
          where: async () => {
            h.statusSets.push({ order: [...h.order], status: values.status });
          },
        }),
      })),
      delete: vi.fn((table: unknown) => ({
        where: async () => {
          if (table === workspace) {
            h.order.push("delete-workspace");
          } else {
            h.orderAtUnsentDelete.push([...h.order]);
          }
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

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.order.length = 0;
  h.orderAtUnsentDelete.length = 0;
  h.statusSets.length = 0;
  h.unsentDeletesAtAudit.length = 0;
  h.getAdminSession.mockResolvedValue({
    user: { id: "admin1", email: "admin@example.com" },
  });
  h.audit.mockImplementation(async () => {
    h.unsentDeletesAtAudit.push(h.orderAtUnsentDelete.length);
  });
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

  it("deletes the unsent channel upload rows after the files, before the audit row and the workspace rows", async () => {
    queueWorkspace(
      [{ image: "avatars/agents/ag1/a.webp" }],
      [{ fileUrl: "attachments/ws-1/t1/u1/report.pdf" }]
    );

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    // The unsent rows are deleted once, when every file was already deleted.
    expect(h.orderAtUnsentDelete).toEqual([
      [
        "storage:attachments/ws-1/t1/u1/report.pdf",
        "storage:avatars/agents/ag1/a.webp",
      ],
    ]);
    expect(h.unsentDeletesAtAudit).toEqual([1]);
  });

  describe("hiding the workspace while its files go", () => {
    it("sets DELETING before the first file is deleted, so uploads and visits stop", async () => {
      queueWorkspace(
        [{ image: "avatars/agents/ag1/a.webp" }],
        [{ fileUrl: "attachments/ws-1/t1/u1/report.pdf" }]
      );

      const res = await DELETE(request(), ctx);

      expect(res.status).toBe(200);
      expect(h.statusSets).toEqual([{ order: [], status: "DELETING" }]);
    });

    it("leaves the workspace DELETING when a file cannot be deleted, and a retry finishes the job", async () => {
      queueWorkspace([], [{ fileUrl: "attachments/a/1" }]);
      h.storageDelete.mockRejectedValueOnce(new Error("storage down"));
      const first = await DELETE(request(), ctx);
      expect(first.status).toBe(502);
      // Not put back to ACTIVE: the delete was asked for, so it stays hidden.
      expect(h.statusSets).toEqual([{ order: [], status: "DELETING" }]);

      // The retry finds the workspace by id whatever its status.
      queueWorkspace([], [{ fileUrl: "attachments/a/1" }]);
      const retry = await DELETE(request(), ctx);

      expect(retry.status).toBe(200);
      expect(h.order).toContain("delete-workspace");
    });

    it("does not touch the status for a wrong name or an unknown workspace", async () => {
      queueWorkspace([], [], "Acme");
      await DELETE(request({ confirmName: "nope" }), ctx);
      h.selectQueue.length = 0;
      h.selectQueue.push([]);
      await DELETE(request(), ctx);

      expect(h.statusSets).toEqual([]);
    });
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
        expect(h.orderAtUnsentDelete).toEqual([]);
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

  // How the file selects are scoped to the workspace is proven where they live,
  // in lib/workspace-storage.test.ts.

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
