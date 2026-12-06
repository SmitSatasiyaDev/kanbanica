import { afterEach, describe, expect, it, vi } from "vitest";
import { errorMessage, sendJson } from "./send-json";

const fetchMock = vi.fn();

function reply(status: number, body?: string) {
  return new Response(body, { status });
}

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function stub() {
  vi.stubGlobal("fetch", fetchMock);
}

describe("sendJson", () => {
  it("sends the JSON body with a content type and returns the parsed reply", async () => {
    stub();
    fetchMock.mockResolvedValue(reply(200, JSON.stringify({ ok: true })));

    const res = await sendJson("/api/x", "POST", { a: 1 }, "Failed");

    expect(res).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith("/api/x", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ a: 1 }),
    });
  });

  it("sends no body and no content type when body is undefined", async () => {
    stub();
    fetchMock.mockResolvedValue(reply(200, "{}"));

    await sendJson("/api/x", "DELETE", undefined, "Failed");

    expect(fetchMock).toHaveBeenCalledWith("/api/x", {
      method: "DELETE",
      headers: undefined,
      body: undefined,
    });
  });

  it("throws the server's error text on a non-OK reply", async () => {
    stub();
    fetchMock.mockResolvedValue(
      reply(409, JSON.stringify({ error: "Slug already in use" }))
    );

    await expect(sendJson("/api/x", "POST", {}, "Failed")).rejects.toThrow(
      "Slug already in use"
    );
  });

  it("throws the fallback when a non-OK reply has no error field", async () => {
    stub();
    fetchMock.mockResolvedValue(reply(500, JSON.stringify({ message: "x" })));

    await expect(sendJson("/api/x", "POST", {}, "Failed")).rejects.toThrow(
      "Failed"
    );
  });

  it("throws the fallback when the error field is empty or not text", async () => {
    stub();
    for (const error of ["", 5, null, { a: 1 }]) {
      fetchMock.mockResolvedValue(reply(400, JSON.stringify({ error })));
      await expect(sendJson("/api/x", "POST", {}, "Failed")).rejects.toThrow(
        "Failed"
      );
    }
  });

  it("throws the fallback when a non-OK reply is not JSON", async () => {
    stub();
    fetchMock.mockResolvedValue(reply(502, "<html>Bad gateway</html>"));

    await expect(sendJson("/api/x", "POST", {}, "Failed")).rejects.toThrow(
      "Failed"
    );
  });

  it("throws the fallback when the network fails", async () => {
    stub();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(sendJson("/api/x", "POST", {}, "Offline")).rejects.toThrow(
      "Offline"
    );
  });
});

describe("errorMessage", () => {
  it("uses an Error's message, else the fallback", () => {
    expect(errorMessage(new Error("Nope"), "Fallback")).toBe("Nope");
    expect(errorMessage(new Error(""), "Fallback")).toBe("Fallback");
    expect(errorMessage("text", "Fallback")).toBe("Fallback");
    expect(errorMessage(undefined, "Fallback")).toBe("Fallback");
  });
});
