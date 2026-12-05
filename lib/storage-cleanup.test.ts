import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ storageDelete: vi.fn() }));

vi.mock("@/lib/storage", () => ({ storage: { delete: h.storageDelete } }));

import { deleteAttachmentFiles } from "@/lib/storage-cleanup";

const rows = [
  { id: "a1", fileUrl: "k1" },
  { id: "a2", fileUrl: "k2" },
];

beforeEach(() => {
  h.storageDelete.mockReset();
  h.storageDelete.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("deleteAttachmentFiles", () => {
  it("returns every id when each storage delete works", async () => {
    expect(await deleteAttachmentFiles(rows)).toEqual(["a1", "a2"]);
  });

  it("keeps the row whose storage delete rejected, and logs it", async () => {
    h.storageDelete.mockImplementation(async (key: string) => {
      if (key === "k1") {
        throw new Error("down");
      }
    });
    expect(await deleteAttachmentFiles(rows)).toEqual(["a2"]);
    expect(console.error).toHaveBeenCalled();
  });

  it("names the row an attachment in the log, not an inline image", async () => {
    // The sweep also covers comment and task attachments, not only inline images.
    h.storageDelete.mockRejectedValueOnce(new Error("down"));
    await deleteAttachmentFiles([rows[0]]);
    expect(console.error).toHaveBeenCalledWith(
      "[storage] could not delete attachment a1; keeping its row",
      expect.any(Error)
    );
  });

  it("handles a storage delete that throws synchronously, per row", () => {
    h.storageDelete.mockImplementation((key: string) => {
      if (key === "k1") {
        throw new Error("sync boom");
      }
      return Promise.resolve();
    });
    return expect(deleteAttachmentFiles(rows)).resolves.toEqual(["a2"]);
  });

  it("counts an already-missing object (NotFound) as removed", async () => {
    h.storageDelete.mockRejectedValue(
      Object.assign(new Error("nf"), { code: "NotFound" })
    );
    expect(await deleteAttachmentFiles(rows)).toEqual(["a1", "a2"]);
    expect(console.error).not.toHaveBeenCalled();
  });
});
