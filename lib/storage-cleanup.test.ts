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

  it("deletes in batches of 50, in order, never more than 50 at once", async () => {
    const many = Array.from({ length: 120 }, (_, i) => ({
      id: `a${i}`,
      fileUrl: `k${i}`,
    }));
    let inFlight = 0;
    let peak = 0;
    h.storageDelete.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
    });

    const removable = await deleteAttachmentFiles(many);

    expect(removable).toEqual(many.map((r) => r.id));
    expect(h.storageDelete).toHaveBeenCalledTimes(120);
    expect(peak).toBeLessThanOrEqual(50);
  });
});
