import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  registerClient: vi.fn(),
  unregisterClient: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/sse-clients", () => ({
  registerClient: h.registerClient,
  unregisterClient: h.unregisterClient,
}));

import { GET } from "./route";

const SESSION = { user: { id: "u1" }, session: { token: "t1" } };
const open = () =>
  GET(new Request("http://localhost/api/me/notifications/stream"));

async function readAll(res: Response) {
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let done = false;
  for (let i = 0; i < 10 && !done; i++) {
    const chunk = await reader?.read();
    done = chunk?.done ?? true;
    if (chunk?.value) {
      text += decoder.decode(chunk.value);
    }
  }
  return { text, done };
}

beforeEach(() => {
  h.getSession.mockReset();
  h.registerClient.mockReset();
  h.unregisterClient.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /api/me/notifications/stream", () => {
  it("no session is 401", async () => {
    h.getSession.mockResolvedValueOnce(null);
    const res = await open();
    expect(res.status).toBe(401);
    expect(h.registerClient).not.toHaveBeenCalled();
  });

  it("a revoked session closes the stream within 60 s", async () => {
    h.getSession.mockResolvedValueOnce(SESSION).mockResolvedValueOnce(null);
    const res = await open();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(h.getSession).toHaveBeenCalledTimes(2);
    expect(h.getSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: { disableRefresh: true } })
    );
    expect(h.unregisterClient).toHaveBeenCalledWith("u1", expect.anything());
    const { text, done } = await readAll(res);
    expect(done).toBe(true);
    expect(text.startsWith(": connected")).toBe(true);
  });

  it("a valid session keeps the stream open", async () => {
    h.getSession.mockResolvedValue(SESSION);
    await open();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(h.unregisterClient).not.toHaveBeenCalled();
    expect(h.getSession).toHaveBeenCalledTimes(3);
  });

  it("a lookup error keeps the stream open", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    h.getSession
      .mockResolvedValueOnce(SESSION)
      .mockRejectedValueOnce(new Error("db down"));
    await open();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(h.unregisterClient).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
