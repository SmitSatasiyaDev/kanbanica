import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getAdminSession: vi.fn(),
  audit: vi.fn(),
  enqueueEmail: vi.fn(),
  storageDelete: vi.fn(),
  selectQueue: [] as unknown[][],
  order: [] as string[],
}));

vi.mock("@/lib/admin-auth", () => ({ getAdminSession: h.getAdminSession }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/email", () => ({ enqueueEmail: h.enqueueEmail }));
vi.mock("@/lib/storage", () => ({ storage: { delete: h.storageDelete } }));
vi.mock("@/lib/db", () => {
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
const request = () =>
  new NextRequest("http://localhost/api/admin/workspaces/ws-1", {
    method: "DELETE",
    body: JSON.stringify({ reason: "abuse" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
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

// Selects, in order: the workspace, its creator, then the agents' images.
function queueWorkspace(images: { image: string | null }[]) {
  h.selectQueue.push(
    [{ id: "ws-1", name: "Acme", createdBy: "u1" }],
    [{ email: "owner@example.com" }],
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

  it("still deletes the workspace when a stored file cannot be deleted", async () => {
    queueWorkspace([
      { image: "avatars/agents/ag1/a.webp" },
      { image: "avatars/agents/ag2/b.webp" },
    ]);
    h.storageDelete.mockRejectedValueOnce(new Error("gone"));

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    expect(h.storageDelete).toHaveBeenCalledTimes(2);
    expect(h.order).toContain("delete-workspace");
  });

  it("touches no storage when no agent has an image", async () => {
    queueWorkspace([{ image: null }]);
    const res = await DELETE(request(), ctx);
    expect(res.status).toBe(200);
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.order).toEqual(["delete-workspace"]);
  });
});
