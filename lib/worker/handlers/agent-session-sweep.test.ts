import { afterEach, describe, expect, it, vi } from "vitest";

const { sweepMock } = vi.hoisted(() => ({ sweepMock: vi.fn() }));

vi.mock("@/lib/agent-session-sweep", () => ({
  sweepAgentSessions: sweepMock,
}));

import { handleAgentSessionSweep } from "@/lib/worker/handlers/agent-session-sweep";

afterEach(() => {
  vi.restoreAllMocks();
  sweepMock.mockReset();
});

describe("handleAgentSessionSweep", () => {
  it("runs the sweep and logs one line with the stats", async () => {
    const stats = { ended: 12, purged: 3, batches: 2 };
    sweepMock.mockResolvedValueOnce(stats);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(handleAgentSessionSweep([])).resolves.toBeUndefined();

    expect(sweepMock).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("[agent-session-sweep] done", stats);
  });

  it("lets a sweep failure reach pg-boss so the run is marked failed", async () => {
    sweepMock.mockRejectedValueOnce(new Error("db down"));
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(handleAgentSessionSweep([])).rejects.toThrow("db down");
  });
});
