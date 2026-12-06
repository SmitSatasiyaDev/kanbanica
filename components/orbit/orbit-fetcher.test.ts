import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OrbitFetchError,
  orbitFetcher,
  orbitLoadErrorMessage,
} from "./orbit-fetcher";

function stubFetch(status: number, body: unknown = {}) {
  const fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      })
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("orbitFetcher", () => {
  it("a 403 throws OrbitFetchError with status 403", async () => {
    stubFetch(403, { error: "Forbidden" });

    const error = await orbitFetcher("/api/admin/audit-log").catch(
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(OrbitFetchError);
    expect((error as OrbitFetchError).status).toBe(403);
  });

  it("returns parsed JSON on 200", async () => {
    const fetchMock = stubFetch(200, { items: [1, 2] });

    await expect(orbitFetcher("/api/admin/audit-log?page=2")).resolves.toEqual({
      items: [1, 2],
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/audit-log?page=2");
  });

  it("throws OrbitFetchError carrying the status for any non-ok response", async () => {
    stubFetch(500, { error: "boom" });

    const error = await orbitFetcher("/x").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(OrbitFetchError);
    expect((error as OrbitFetchError).status).toBe(500);
  });
});

describe("orbitFetcher server text and request options", () => {
  it("keeps the server's error text on the thrown error", async () => {
    stubFetch(429, { error: "Too many requests. Try again in a minute." });

    const error = (await orbitFetcher("/x").catch(
      (e: unknown) => e
    )) as OrbitFetchError;

    expect(error.status).toBe(429);
    expect(error.serverMessage).toBe(
      "Too many requests. Try again in a minute."
    );
  });

  it("has no server text when the body is not JSON or has no error string", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("<html>bad gateway</html>", { status: 502 })
      )
    );
    const notJson = (await orbitFetcher("/x").catch(
      (e: unknown) => e
    )) as OrbitFetchError;
    expect(notJson.serverMessage).toBeNull();

    stubFetch(400, { error: 42 });
    const notString = (await orbitFetcher("/x").catch(
      (e: unknown) => e
    )) as OrbitFetchError;
    expect(notString.serverMessage).toBeNull();
  });

  it("passes a request init (body, signal) through to fetch", async () => {
    const fetchMock = stubFetch(200, { ok: true });
    const controller = new AbortController();
    const init = {
      method: "POST",
      body: "{}",
      signal: controller.signal,
    } satisfies RequestInit;

    await orbitFetcher("/x", init);

    expect(fetchMock).toHaveBeenCalledWith("/x", init);
  });
});

describe("orbitLoadErrorMessage", () => {
  it("shows the server's text for a client error that is not auth or not-found", () => {
    expect(
      orbitLoadErrorMessage(
        new OrbitFetchError(429, "Too many requests. Try again in a minute.")
      )
    ).toBe("Too many requests. Try again in a minute.");
    expect(
      orbitLoadErrorMessage(new OrbitFetchError(400, "Invalid page."))
    ).toBe("Invalid page.");
  });

  it("never shows server text for 401, 403, 404 or a server fault", () => {
    expect(orbitLoadErrorMessage(new OrbitFetchError(403, "Forbidden"))).toBe(
      "Your admin access ended. Reload the page to sign in again."
    );
    expect(orbitLoadErrorMessage(new OrbitFetchError(404, "No such row"))).toBe(
      "Not found."
    );
    expect(orbitLoadErrorMessage(new OrbitFetchError(500, "boom"))).toBe(
      "Couldn't load this page. Try again."
    );
  });

  it("ignores empty or very long server text", () => {
    expect(orbitLoadErrorMessage(new OrbitFetchError(400, "  "))).toBe(
      "Couldn't load this page. Try again."
    );
    expect(
      orbitLoadErrorMessage(new OrbitFetchError(400, "x".repeat(300)))
    ).toBe("Couldn't load this page. Try again.");
  });

  it("maps 403 to the access-ended copy", () => {
    const copy = "Your admin access ended. Reload the page to sign in again.";

    expect(orbitLoadErrorMessage(new OrbitFetchError(403))).toBe(copy);
    expect(orbitLoadErrorMessage(new OrbitFetchError(401))).toBe(copy);
  });

  it("maps 404 and everything else to their copy", () => {
    expect(orbitLoadErrorMessage(new OrbitFetchError(404))).toBe("Not found.");
    expect(orbitLoadErrorMessage(new OrbitFetchError(500))).toBe(
      "Couldn't load this page. Try again."
    );
    expect(orbitLoadErrorMessage(new Error("network down"))).toBe(
      "Couldn't load this page. Try again."
    );
    expect(orbitLoadErrorMessage(undefined)).toBe(
      "Couldn't load this page. Try again."
    );
  });
});
