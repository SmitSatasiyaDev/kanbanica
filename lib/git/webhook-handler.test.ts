import { createHash, createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// One test per row of the Ruling 9 table, plus the replay, stale, release,
// limiter and logging rules. The signature check and the event parser are real;
// everything that touches the database or the cards is mocked.

const h = vi.hoisted(() => ({
  enabled: vi.fn(),
  peekRateLimit: vi.fn(),
  consumeRateLimits: vi.fn(),
  loadBindingForWebhook: vi.fn(),
  claimDelivery: vi.fn(),
  releaseDelivery: vi.fn(),
  touchBindingDelivery: vi.fn(),
  applyGithubEvent: vi.fn(),
}));

vi.mock("@/lib/integration-settings", () => ({
  isGithubWebhooksEnabled: h.enabled,
}));
vi.mock("@/lib/rate-limit-db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/rate-limit-db")>();
  return {
    ...actual,
    peekRateLimit: h.peekRateLimit,
    consumeRateLimits: h.consumeRateLimits,
  };
});
vi.mock("@/lib/client-ip/header", () => ({
  clientIpHeaderName: () => "x-test-client-ip",
}));
vi.mock("@/lib/services/git-binding-service", () => ({
  loadBindingForWebhook: h.loadBindingForWebhook,
  claimDelivery: h.claimDelivery,
  releaseDelivery: h.releaseDelivery,
  touchBindingDelivery: h.touchBindingDelivery,
}));
vi.mock("@/lib/services/git-effects-service", () => ({
  applyGithubEvent: h.applyGithubEvent,
}));

import { handleGithubWebhook } from "@/lib/git/webhook-handler";

const ID = "0b9a4f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const SECRET = "test-webhook-secret-value-0123456789";
const binding = {
  id: ID,
  workspaceId: "ws-1",
  repoFullName: "acme/web",
  autoStatus: true,
  cardKeyPrefix: "KAN",
  secrets: [SECRET],
};

function prPayload(over: Record<string, unknown> = {}) {
  return {
    action: "opened",
    repository: { full_name: "Acme/Web", default_branch: "main" },
    pull_request: {
      number: 12,
      title: "KAN-3 login",
      body: "",
      draft: false,
      merged: false,
      state: "open",
      updated_at: new Date().toISOString(),
      head: { ref: "kan-3", repo: { full_name: "Acme/Web" } },
      base: { ref: "main" },
      ...over,
    },
  };
}

function sign(body: string, secret = SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

function req(
  body: string,
  over: {
    headers?: Record<string, string | null | undefined>;
    signature?: string;
  } = {}
): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-hub-signature-256": over.signature ?? sign(body),
    "x-github-event": "pull_request",
    "x-github-delivery": "d-1",
    "x-test-client-ip": "203.0.113.9",
  };
  for (const [k, v] of Object.entries(over.headers ?? {})) {
    if (v === null) {
      delete headers[k];
    } else if (v !== undefined) {
      headers[k] = v;
    }
  }
  return new Request("http://localhost/api/integrations/github/x/webhook", {
    method: "POST",
    headers,
    body,
  });
}

const run = (r: Request, id = ID) => handleGithubWebhook(r, id);
const json = async (res: Response) => res.json();
const validBody = () => JSON.stringify(prPayload());

// What each IP-limit failure consumed.
const ipConsumes = () =>
  h.consumeRateLimits.mock.calls.filter(([checks]) =>
    String(checks[0].key).startsWith("github-webhook:ip:")
  );
const bindingConsumes = () =>
  h.consumeRateLimits.mock.calls.filter(([checks]) =>
    String(checks[0].key).startsWith("github-webhook:binding:")
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  h.enabled.mockResolvedValue(true);
  h.peekRateLimit.mockResolvedValue({ key: "k", ok: true, retryAfter: 0 });
  h.consumeRateLimits.mockImplementation(async (checks: { key: string }[]) =>
    checks.map((c) => ({ key: c.key, ok: true, retryAfter: 0 }))
  );
  h.loadBindingForWebhook.mockResolvedValue(binding);
  h.claimDelivery.mockResolvedValue(true);
  h.releaseDelivery.mockResolvedValue(undefined);
  h.touchBindingDelivery.mockResolvedValue(undefined);
  h.applyGithubEvent.mockResolvedValue({ changedTaskIds: [] });
});

describe("Ruling 9, row by row", () => {
  it("1: the platform switch off is 404", async () => {
    h.enabled.mockResolvedValue(false);
    const res = await run(req(validBody()));
    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({ error: "Not found" });
    expect(h.loadBindingForWebhook).not.toHaveBeenCalled();
  });

  it("2: an id that is not a 36-character uuid is 404 and costs the IP a failure", async () => {
    for (const id of [
      "nope",
      `${ID}0`,
      ID.toUpperCase().slice(0, 35),
      "../x",
    ]) {
      const res = await run(req(validBody()), id);
      expect(res.status).toBe(404);
      expect(await json(res)).toEqual({ error: "Not found" });
    }
    expect(h.loadBindingForWebhook).not.toHaveBeenCalled();
    expect(ipConsumes()).toHaveLength(4);
  });

  it("2: a bad id from an IP whose failure bucket is spent is 429 and writes nothing", async () => {
    h.peekRateLimit.mockResolvedValue({ key: "k", ok: false, retryAfter: 9 });
    const res = await run(req(validBody()), "nope");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("9");
    expect(ipConsumes()).toHaveLength(0);
    expect(h.loadBindingForWebhook).not.toHaveBeenCalled();
  });

  it("3: an IP whose failure bucket is spent is 429 with Retry-After", async () => {
    h.peekRateLimit.mockResolvedValue({ key: "k", ok: false, retryAfter: 37 });
    const res = await run(req(validBody()));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("37");
    expect(await json(res)).toEqual({ error: "Too many requests" });
    expect(h.loadBindingForWebhook).not.toHaveBeenCalled();
    expect(h.peekRateLimit).toHaveBeenCalledWith(
      "github-webhook:ip:203.0.113.9",
      1200,
      60_000
    );
  });

  it("3: with no client IP header the IP limit is skipped", async () => {
    const res = await run(
      req(validBody(), { headers: { "x-test-client-ip": null } })
    );
    expect(res.status).toBe(200);
    expect(h.peekRateLimit).not.toHaveBeenCalled();
    expect(ipConsumes()).toHaveLength(0);
  });

  it("4: a declared content-length over 2 MiB is 413 before the binding is read", async () => {
    const res = await run(
      req(validBody(), {
        headers: { "content-length": String(2 * 1024 * 1024 + 1) },
      })
    );
    expect(res.status).toBe(413);
    expect(await json(res)).toEqual({ error: "Request too large" });
    expect(h.loadBindingForWebhook).not.toHaveBeenCalled();
  });

  it("4: a body that grows past 2 MiB while it is read is 413", async () => {
    const big = "a".repeat(2 * 1024 * 1024 + 10);
    const res = await run(req(big));
    expect(res.status).toBe(413);
    expect(await json(res)).toEqual({ error: "Request too large" });
    expect(h.applyGithubEvent).not.toHaveBeenCalled();
  });

  it("5: another content type is 415", async () => {
    const res = await run(
      req(validBody(), {
        headers: { "content-type": "application/x-www-form-urlencoded" },
      })
    );
    expect(res.status).toBe(415);
    expect(await json(res)).toEqual({
      error: "Use content type application/json",
    });
    expect(h.loadBindingForWebhook).not.toHaveBeenCalled();
  });

  it("5: application/json with a charset is accepted", async () => {
    const res = await run(
      req(validBody(), {
        headers: { "content-type": "application/json; charset=utf-8" },
      })
    );
    expect(res.status).toBe(200);
  });

  it("6: an unknown binding is 404", async () => {
    h.loadBindingForWebhook.mockResolvedValue(null);
    const res = await run(req(validBody()));
    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({ error: "Not found" });
    expect(ipConsumes()).toHaveLength(1);
  });

  it("6: the binding is loaded before the body is read", async () => {
    h.loadBindingForWebhook.mockResolvedValue(null);
    const r = req(validBody());
    await run(r);
    expect(r.bodyUsed).toBe(false);
  });

  it("7: an unreadable secret is 503 and logs only the binding id", async () => {
    h.loadBindingForWebhook.mockResolvedValue("unreadable");
    const res = await run(req(validBody()));
    expect(res.status).toBe(503);
    expect(await json(res)).toEqual({ error: "Service unavailable" });
    const logged = vi
      .mocked(console.error)
      .mock.calls.map((c) => c.join(" "))
      .join("\n");
    expect(logged).toContain(`[github] secret unreadable binding=${ID}`);
  });

  it("8: a missing or malformed signature is 401", async () => {
    const body = validBody();
    for (const signature of ["", "sha256=abc", `sha1=${"a".repeat(40)}`]) {
      const res = await run(req(body, { signature }));
      expect(res.status).toBe(401);
      expect(await json(res)).toEqual({ error: "Invalid signature" });
    }
    const none = await run(
      req(body, { headers: { "x-hub-signature-256": null } })
    );
    expect(none.status).toBe(401);
  });

  it("8: a wrong signature is 401 and writes nothing", async () => {
    const body = validBody();
    const res = await run(
      req(body, { signature: sign(body, "another-secret") })
    );
    expect(res.status).toBe(401);
    expect(await json(res)).toEqual({ error: "Invalid signature" });
    expect(h.claimDelivery).not.toHaveBeenCalled();
    expect(h.applyGithubEvent).not.toHaveBeenCalled();
    expect(h.touchBindingDelivery).not.toHaveBeenCalled();
    expect(h.releaseDelivery).not.toHaveBeenCalled();
    // The failure is charged to the IP, not to the binding.
    expect(ipConsumes()).toHaveLength(1);
    expect(bindingConsumes()).toHaveLength(0);
  });

  it("8: a body changed by one byte after signing is 401", async () => {
    const body = validBody();
    const res = await run(req(`${body} `, { signature: sign(body) }));
    expect(res.status).toBe(401);
  });

  it("8: the previous secret still verifies", async () => {
    h.loadBindingForWebhook.mockResolvedValue({
      ...binding,
      secrets: ["new-secret", SECRET],
    });
    const res = await run(req(validBody()));
    expect(res.status).toBe(200);
  });

  it("9: over the per-binding limit is 429 with Retry-After", async () => {
    h.consumeRateLimits.mockImplementation(async (checks: { key: string }[]) =>
      checks.map((c) => ({ key: c.key, ok: false, retryAfter: 12 }))
    );
    const res = await run(req(validBody()));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("12");
    expect(await json(res)).toEqual({ error: "Too many requests" });
    expect(h.claimDelivery).not.toHaveBeenCalled();
  });

  it("9: the per-binding limit is 600 a minute on the binding id", async () => {
    await run(req(validBody()));
    expect(bindingConsumes()).toEqual([
      [[{ key: `github-webhook:binding:${ID}`, limit: 600, windowMs: 60_000 }]],
    ]);
  });

  it("10: a bad event or delivery header is 400 Invalid delivery", async () => {
    for (const headers of [
      { "x-github-event": "Pull Request" },
      { "x-github-event": "a".repeat(51) },
      { "x-github-event": null },
      { "x-github-delivery": "has space" },
      { "x-github-delivery": "a".repeat(101) },
      { "x-github-delivery": null },
    ]) {
      const res = await run(req(validBody(), { headers }));
      expect(res.status).toBe(400);
      expect(await json(res)).toEqual({ error: "Invalid delivery" });
    }
    expect(h.claimDelivery).not.toHaveBeenCalled();
  });

  it("11: a body that is not JSON is 400 Invalid JSON", async () => {
    const body = "not json";
    const res = await run(req(body));
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ error: "Invalid JSON" });
  });

  it("12: a payload for another repository is 422", async () => {
    const body = JSON.stringify({
      ...prPayload(),
      repository: { full_name: "evil/other" },
    });
    const res = await run(req(body));
    expect(res.status).toBe(422);
    expect(await json(res)).toEqual({
      error: "Repository does not match this webhook",
    });
    expect(h.claimDelivery).not.toHaveBeenCalled();
  });

  it("12: the repository is compared in lower case", async () => {
    const res = await run(req(validBody()));
    expect(res.status).toBe(200);
  });

  it("13: a ping touches the binding and answers 200 without a claim", async () => {
    const body = JSON.stringify({
      zen: "Keep it logically awesome.",
      repository: { full_name: "acme/web" },
    });
    const res = await run(req(body, { headers: { "x-github-event": "ping" } }));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true });
    expect(h.touchBindingDelivery).toHaveBeenCalledTimes(1);
    expect(h.touchBindingDelivery.mock.calls[0]).toHaveLength(2);
    expect(h.touchBindingDelivery.mock.calls[0][0]).toBe(ID);
    expect(h.claimDelivery).not.toHaveBeenCalled();
  });

  it("13: an event, an action or a stale event that is ignored is 202 with the reason", async () => {
    const other = await run(
      req(validBody(), { headers: { "x-github-event": "push" } })
    );
    expect(other.status).toBe(202);
    expect(await json(other)).toEqual({ ok: true, ignored: "event" });

    const action = await run(
      req(
        JSON.stringify(prPayload({}) && { ...prPayload(), action: "labeled" })
      )
    );
    expect(action.status).toBe(202);
    expect(await json(action)).toEqual({ ok: true, ignored: "action" });
    expect(h.claimDelivery).not.toHaveBeenCalled();
    expect(h.applyGithubEvent).not.toHaveBeenCalled();
  });

  it("an event older than 7 days is ignored as stale", async () => {
    const old = new Date(Date.now() - 8 * 86_400_000).toISOString();
    const res = await run(req(JSON.stringify(prPayload({ updated_at: old }))));
    expect(res.status).toBe(202);
    expect(await json(res)).toEqual({ ok: true, ignored: "stale" });
    expect(h.claimDelivery).not.toHaveBeenCalled();
    expect(h.applyGithubEvent).not.toHaveBeenCalled();
  });

  it("14: a claim already held answers duplicate and applies nothing", async () => {
    h.claimDelivery.mockResolvedValue(false);
    const res = await run(req(validBody()));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true, duplicate: true });
    expect(h.applyGithubEvent).not.toHaveBeenCalled();
    expect(h.touchBindingDelivery).not.toHaveBeenCalled();
  });

  it("14: the claim carries the body's sha256 and a time", async () => {
    const body = validBody();
    await run(req(body));
    const [id, delivery, sha, at] = h.claimDelivery.mock.calls[0];
    expect(id).toBe(ID);
    expect(delivery).toBe("d-1");
    expect(sha).toBe(createHash("sha256").update(body).digest("hex"));
    expect(at).toBeInstanceOf(Date);
  });

  it("15 and 16: a valid event is applied, then the claim is completed, then 200", async () => {
    const res = await run(req(validBody()));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true });
    expect(h.applyGithubEvent).toHaveBeenCalledTimes(1);
    const [b, event, delivery] = h.applyGithubEvent.mock.calls[0];
    expect(b).toBe(binding);
    expect(event).toMatchObject({
      kind: "pull_request",
      action: "opened",
      number: 12,
    });
    expect(delivery).toBe("d-1");
    expect(h.touchBindingDelivery).toHaveBeenCalledWith(
      ID,
      expect.any(Date),
      "d-1"
    );
    const applyOrder = h.applyGithubEvent.mock.invocationCallOrder[0];
    const touchOrder = h.touchBindingDelivery.mock.invocationCallOrder[0];
    expect(applyOrder).toBeLessThan(touchOrder);
  });

  it("16: the answer never carries counts or task data", async () => {
    h.applyGithubEvent.mockResolvedValue({ changedTaskIds: ["t1", "t2"] });
    const res = await run(req(validBody()));
    expect(await json(res)).toEqual({ ok: true });
  });
});

describe("replay, failure and limits", () => {
  it("a second delivery with the same id is a no-op", async () => {
    h.claimDelivery.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const body = validBody();
    const first = await run(req(body));
    const second = await run(req(body));
    expect(await json(first)).toEqual({ ok: true });
    expect(await json(second)).toEqual({ ok: true, duplicate: true });
    expect(h.applyGithubEvent).toHaveBeenCalledTimes(1);
  });

  it("the same body under a fresh delivery id hashes to the same claim key", async () => {
    const body = validBody();
    await run(req(body));
    await run(req(body, { headers: { "x-github-delivery": "d-2" } }));
    const hashes = h.claimDelivery.mock.calls.map((c) => c[2]);
    expect(hashes[0]).toBe(hashes[1]);
  });

  it("a failed apply releases the claim so a redelivery runs", async () => {
    h.applyGithubEvent.mockRejectedValue(new Error("db down"));
    const res = await run(req(validBody()));
    expect(res.status).toBe(500);
    expect(await json(res)).toEqual({ error: "Internal error" });
    const claimedAt = h.claimDelivery.mock.calls[0][3];
    expect(h.releaseDelivery).toHaveBeenCalledWith(ID, "d-1", claimedAt);
    expect(h.touchBindingDelivery).not.toHaveBeenCalled();
  });

  it("release gets the very time the claim was made with", async () => {
    h.applyGithubEvent.mockRejectedValue(new Error("x"));
    await run(req(validBody()));
    const claimedAt = h.claimDelivery.mock.calls[0][3] as Date;
    const releasedAt = h.releaseDelivery.mock.calls[0][2] as Date;
    expect(releasedAt).toBe(claimedAt);
  });

  it("a release that itself fails still answers 500", async () => {
    h.applyGithubEvent.mockRejectedValue(new Error("x"));
    h.releaseDelivery.mockRejectedValue(new Error("db down"));
    const res = await run(req(validBody()));
    expect(res.status).toBe(500);
  });

  it("a failure to complete the claim after the apply also releases it", async () => {
    h.touchBindingDelivery.mockRejectedValue(new Error("db down"));
    const res = await run(req(validBody()));
    expect(res.status).toBe(500);
    expect(h.releaseDelivery).toHaveBeenCalledTimes(1);
  });

  it("the per-binding limit counts only verified requests", async () => {
    const body = validBody();
    await run(req(body, { signature: sign(body, "wrong") }));
    await run(req(body, { signature: "" }));
    expect(bindingConsumes()).toHaveLength(0);
    await run(req(body));
    expect(bindingConsumes()).toHaveLength(1);
  });

  it("the per-IP bucket counts only failed requests", async () => {
    await run(req(validBody()));
    expect(ipConsumes()).toHaveLength(0);
    h.loadBindingForWebhook.mockResolvedValue(null);
    await run(req(validBody()));
    const body = validBody();
    h.loadBindingForWebhook.mockResolvedValue(binding);
    await run(req(body, { signature: sign(body, "wrong") }));
    await run(req(validBody(), { headers: { "content-type": "text/plain" } }));
    expect(ipConsumes()).toHaveLength(3);
    expect(ipConsumes()[0][0][0]).toEqual({
      key: "github-webhook:ip:203.0.113.9",
      limit: 1200,
      windowMs: 60_000,
    });
  });

  it("the limiter down is 503 for the binding limit and allowed for the IP limit", async () => {
    // The IP limit fails open, on the read and on the charge.
    h.peekRateLimit.mockRejectedValue(new Error("db down"));
    const ok = await run(req(validBody()));
    expect(ok.status).toBe(200);

    h.loadBindingForWebhook.mockResolvedValue(null);
    h.consumeRateLimits.mockRejectedValue(new Error("db down"));
    const missing = await run(req(validBody()));
    expect(missing.status).toBe(404);

    // The binding limit fails closed.
    h.loadBindingForWebhook.mockResolvedValue(binding);
    const closed = await run(req(validBody()));
    expect(closed.status).toBe(503);
    expect(await json(closed)).toEqual({ error: "Service unavailable" });
    expect(h.claimDelivery).toHaveBeenCalledTimes(1);
  });

  it("an unexpected error before the claim is a 500, not a crash", async () => {
    h.enabled.mockRejectedValue(new Error("db down"));
    const res = await run(req(validBody()));
    expect(res.status).toBe(500);
    expect(await json(res)).toEqual({ error: "Internal error" });
  });
});

describe("logging", () => {
  const allLogs = () =>
    [
      ...vi.mocked(console.log).mock.calls,
      ...vi.mocked(console.error).mock.calls,
      ...vi.mocked(console.warn).mock.calls,
    ]
      .map((c) => c.map(String).join(" "))
      .join("\n");

  it("writes one line per webhook with binding, delivery, event, result and ms", async () => {
    await run(req(validBody()));
    const lines = vi.mocked(console.log).mock.calls.map((c) => String(c[0]));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      new RegExp(
        `^\\[github\\] binding=${ID} delivery=d-1 event=pull_request result=200 ms=\\d+$`
      )
    );
  });

  it("never logs the body, the signature or the secret", async () => {
    const body = JSON.stringify(prPayload({ title: "TOPSECRET-TITLE KAN-3" }));
    const signature = sign(body);
    await run(req(body, { signature }));
    await run(req(body, { signature: sign(body, "bad-secret-9876") }));
    h.applyGithubEvent.mockRejectedValue(
      new Error(`insert failed with ${SECRET} TOPSECRET-TITLE`)
    );
    await run(req(body, { headers: { "x-github-delivery": "d-2" } }));
    const logs = allLogs();
    expect(logs).not.toContain("TOPSECRET-TITLE");
    expect(logs).not.toContain(signature);
    expect(logs).not.toContain(signature.slice("sha256=".length));
    expect(logs).not.toContain(SECRET);
    expect(logs).not.toContain("bad-secret-9876");
    expect(logs).not.toContain("insert failed");
  });

  it("logs a dash for values that were never validated", async () => {
    const evil = "x result=200 FAKE-LOG-LINE";
    const res = await run(
      req(validBody(), {
        headers: { "content-type": "text/plain", "x-github-event": evil },
      })
    );
    expect(res.status).toBe(415);
    const res2 = await run(req(validBody()), "not-a-uuid");
    expect(res2.status).toBe(404);
    const lines = vi.mocked(console.log).mock.calls.map((c) => String(c[0]));
    expect(lines.join("\n")).not.toContain("FAKE-LOG-LINE");
    expect(lines[0]).toContain("delivery=- event=-");
    expect(lines[1]).toContain("binding=- delivery=- event=-");
  });

  it("an invalid delivery header is logged as a dash too", async () => {
    await run(
      req(validBody(), { headers: { "x-github-delivery": "bad delivery id" } })
    );
    const line = String(vi.mocked(console.log).mock.calls[0][0]);
    expect(line).toContain("delivery=-");
    expect(line).not.toContain("bad delivery");
  });

  it("logs only the error name for a failed apply", async () => {
    class DbError extends Error {
      override name = "PostgresError";
    }
    h.applyGithubEvent.mockRejectedValue(new DbError("params: [1,2,3] secret"));
    await run(req(validBody()));
    const logs = allLogs();
    expect(logs).toContain("PostgresError");
    expect(logs).not.toContain("params");
    expect(logs).not.toContain("secret");
  });
});
