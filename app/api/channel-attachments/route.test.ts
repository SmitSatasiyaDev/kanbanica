import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  getWorkspaceMembership: vi.fn(),
  rateLimit: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  insertValues: vi.fn(),
  deleteWhere: vi.fn(),
  unsentCount: 0,
  // The status of the workspace row, or null for no such workspace.
  workspaceStatus: "ACTIVE" as string | null,
  // What the workspace row reads as once the file has been uploaded (the
  // workspace may have started deleting meanwhile). Undefined: unchanged.
  statusAfterUpload: undefined as string | null | undefined,
  order: [] as string[],
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceMembership: h.getWorkspaceMembership,
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: h.rateLimit }));
vi.mock("@/lib/storage", () => ({
  storage: { upload: h.upload, delete: h.remove },
}));
vi.mock("@/lib/db", async () => {
  const { workspace } = await import("@/db/schema");
  return {
    db: {
      // Two reads: the workspace row (by its table) and the unsent-upload count.
      select: () => ({
        from: (table: unknown) => ({
          where: () => {
            const status =
              h.upload.mock.calls.length > 0 &&
              h.statusAfterUpload !== undefined
                ? h.statusAfterUpload
                : h.workspaceStatus;
            const rows =
              table === workspace
                ? status === null
                  ? []
                  : [{ status }]
                : [{ count: h.unsentCount }];
            return Object.assign(Promise.resolve(rows), {
              limit: async () => rows,
            });
          },
        }),
      }),
      insert: () => ({ values: h.insertValues }),
      delete: () => ({ where: h.deleteWhere }),
    },
  };
});

import { POST } from "./route";

function uploadRequest() {
  const form = new FormData();
  form.set("file", new File(["hello"], "notes.txt", { type: "text/plain" }));
  form.set("workspaceId", "ws-1");
  return new NextRequest("http://localhost/api/channel-attachments", {
    method: "POST",
    body: form,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.order.length = 0;
  h.unsentCount = 0;
  h.workspaceStatus = "ACTIVE";
  h.statusAfterUpload = undefined;
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  h.getWorkspaceMembership.mockResolvedValue({ role: "MEMBER" });
  h.rateLimit.mockReturnValue({ ok: true });
  h.insertValues.mockImplementation(async () => {
    h.order.push("insert-row");
  });
  h.upload.mockImplementation(async () => {
    h.order.push("upload-file");
  });
  h.remove.mockImplementation(async () => {
    h.order.push("delete-file");
  });
  h.deleteWhere.mockImplementation(async () => {
    h.order.push("delete-row");
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("POST /api/channel-attachments", () => {
  it("saves the row first, then uploads the file, and keeps both", async () => {
    const res = await POST(uploadRequest());

    expect(res.status).toBe(200);
    // A row exists for every file that reaches storage, so the sweep can find it.
    expect(h.order).toEqual(["insert-row", "upload-file"]);
    expect(h.deleteWhere).not.toHaveBeenCalled();
    expect(h.remove).not.toHaveBeenCalled();
  });

  it("saves an unsent upload with no message id", async () => {
    await POST(uploadRequest());

    const [values] = h.insertValues.mock.calls[0];
    expect(values.messageId).toBeNull();
    expect(values.uploadedBy).toBe("u1");
    expect(values.fileUrl).toMatch(/^channels\/ws-1\//);
    const [key] = h.upload.mock.calls[0];
    expect(key).toBe(values.fileUrl);
  });

  describe("workspace status", () => {
    it.each([["DELETING"], ["SUSPENDED"]])(
      "refuses a %s workspace and stores nothing",
      async (status) => {
        h.workspaceStatus = status;

        const res = await POST(uploadRequest());

        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "Workspace not found" });
        expect(h.insertValues).not.toHaveBeenCalled();
        expect(h.upload).not.toHaveBeenCalled();
      }
    );

    it("refuses a workspace that does not exist", async () => {
      h.workspaceStatus = null;

      const res = await POST(uploadRequest());

      expect(res.status).toBe(404);
      expect(h.upload).not.toHaveBeenCalled();
    });

    it("still refuses a non-member before reading the workspace", async () => {
      h.getWorkspaceMembership.mockResolvedValue(null);
      h.workspaceStatus = "DELETING";

      const res = await POST(uploadRequest());

      expect(res.status).toBe(403);
    });
  });

  describe("when the workspace starts deleting while the file uploads", () => {
    it("removes the file and the row, and answers 404, so nothing is orphaned", async () => {
      h.statusAfterUpload = "DELETING";

      const res = await POST(uploadRequest());

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Workspace not found" });
      const [values] = h.insertValues.mock.calls[0];
      expect(h.remove).toHaveBeenCalledWith(values.fileUrl);
      expect(h.order).toEqual([
        "insert-row",
        "upload-file",
        "delete-file",
        "delete-row",
      ]);
    });

    it("keeps the row when the file cannot be removed, so the sweep finds the key", async () => {
      h.statusAfterUpload = "DELETING";
      h.remove.mockRejectedValue(new Error("storage down"));

      const res = await POST(uploadRequest());

      expect(res.status).toBe(404);
      expect(h.deleteWhere).not.toHaveBeenCalled();
    });

    it("keeps the upload when the workspace is still ACTIVE", async () => {
      h.statusAfterUpload = "ACTIVE";

      const res = await POST(uploadRequest());

      expect(res.status).toBe(200);
      expect(h.remove).not.toHaveBeenCalled();
      expect(h.deleteWhere).not.toHaveBeenCalled();
    });
  });

  describe("when the upload fails (the file may or may not be stored)", () => {
    it("deletes the file, then the row, when the upload fails", async () => {
      h.upload.mockRejectedValue(new Error("storage down"));

      const res = await POST(uploadRequest());

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Couldn't upload this file." });
      // A lost response can leave the object written, so the file is deleted
      // (a missing file counts as deleted) before its row goes.
      const [values] = h.insertValues.mock.calls[0];
      expect(h.remove).toHaveBeenCalledWith(values.fileUrl);
      expect(h.deleteWhere).toHaveBeenCalledTimes(1);
      expect(h.order).toEqual(["insert-row", "delete-file", "delete-row"]);
    });

    it("keeps the row when the file cannot be deleted either, so the sweep finds the key", async () => {
      h.upload.mockRejectedValue(new Error("lost response"));
      h.remove.mockRejectedValue(new Error("storage down"));

      const res = await POST(uploadRequest());

      expect(res.status).toBe(500);
      expect(h.deleteWhere).not.toHaveBeenCalled();
    });

    it("deletes the row when the file turns out to be missing", async () => {
      h.upload.mockRejectedValue(new Error("never written"));
      h.remove.mockRejectedValue(
        Object.assign(new Error("missing"), { code: "NotFound" })
      );

      const res = await POST(uploadRequest());

      expect(res.status).toBe(500);
      expect(h.deleteWhere).toHaveBeenCalledTimes(1);
    });

    it("handles an upload that throws synchronously the same way", async () => {
      h.upload.mockImplementation(() => {
        throw new Error("sync");
      });

      const res = await POST(uploadRequest());

      expect(res.status).toBe(500);
      expect(h.remove).toHaveBeenCalledTimes(1);
      expect(h.deleteWhere).toHaveBeenCalledTimes(1);
    });
  });

  it("still answers 500 when removing the row also fails", async () => {
    h.upload.mockRejectedValue(new Error("storage down"));
    h.deleteWhere.mockRejectedValue(new Error("db down"));

    const res = await POST(uploadRequest());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Couldn't upload this file." });
  });

  it("uploads nothing when the row cannot be saved", async () => {
    h.insertValues.mockRejectedValue(new Error("db down"));

    const res = await POST(uploadRequest());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Couldn't upload this file." });
    expect(h.upload).not.toHaveBeenCalled();
  });

  describe("unsent upload cap", () => {
    it("accepts the 20th unsent file", async () => {
      h.unsentCount = 19;
      expect((await POST(uploadRequest())).status).toBe(200);
    });

    it("refuses the 21st with 429 and stores nothing", async () => {
      h.unsentCount = 20;

      const res = await POST(uploadRequest());

      expect(res.status).toBe(429);
      expect(await res.json()).toEqual({
        error:
          "Too many files waiting to be sent. Send your message or remove some files first.",
      });
      expect(h.insertValues).not.toHaveBeenCalled();
      expect(h.upload).not.toHaveBeenCalled();
    });
  });
});
