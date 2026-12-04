import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  setPendingJoin: vi.fn(),
  readPendingJoin: vi.fn(),
  clearPendingJoin: vi.fn(),
  joinViaLink: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ env: { APP_URL: "http://localhost:3000" } }));
vi.mock("@/lib/pending-join", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/pending-join")>(
      "@/lib/pending-join"
    );
  return {
    isValidInviteToken: actual.isValidInviteToken,
    setPendingJoin: h.setPendingJoin,
    readPendingJoin: h.readPendingJoin,
    clearPendingJoin: h.clearPendingJoin,
  };
});
vi.mock("@/app/actions/workspace", () => ({ joinViaLink: h.joinViaLink }));

import { GET as consume } from "@/app/api/join/consume/route";
import { GET as stash } from "@/app/api/join/[token]/route";

beforeEach(() => {
  for (const m of Object.values(h)) {
    m.mockReset();
  }
});

describe("shared invite-link redirect handlers", () => {
  it("opening the link while signed out stashes the token and goes to login", async () => {
    const res = await stash(new Request("http://x"), {
      params: Promise.resolve({ token: "tok123" }),
    });
    expect(h.setPendingJoin).toHaveBeenCalledWith("tok123");
    expect(res.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("a malformed token is not stashed", async () => {
    const res = await stash(new Request("http://x"), {
      params: Promise.resolve({ token: "a/b" }),
    });
    expect(h.setPendingJoin).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("after sign-in the pending link goes to the confirmation page without joining", async () => {
    h.readPendingJoin.mockResolvedValue("tok123");
    const res = await consume();
    expect(h.clearPendingJoin).toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/join/tok123"
    );
    expect(h.joinViaLink).not.toHaveBeenCalled();
  });

  it("without a pending token falls back to /post-auth", async () => {
    h.readPendingJoin.mockResolvedValue(null);
    const res = await consume();
    expect(res.headers.get("location")).toBe("http://localhost:3000/post-auth");
    expect(h.joinViaLink).not.toHaveBeenCalled();
  });

  it("a malformed pending token falls back to /post-auth", async () => {
    h.readPendingJoin.mockResolvedValue("../x");
    const res = await consume();
    expect(h.clearPendingJoin).toHaveBeenCalled();
    expect(res.headers.get("location")).toBe("http://localhost:3000/post-auth");
    expect(h.joinViaLink).not.toHaveBeenCalled();
  });
});
