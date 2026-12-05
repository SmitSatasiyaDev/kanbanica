import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";

const mocks = vi.hoisted(() => ({
  withConnectionSession: vi.fn(),
  findConnectionSession: vi.fn(),
  endConnectionSession: vi.fn(),
  createComment: vi.fn(),
  isMcpEnabled: vi.fn(),
  resolveApiToken: vi.fn(),
  rateLimit: vi.fn(),
  consumeRateLimits: vi.fn(),
  listWorkspaces: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  env: {
    APP_URL: "https://app.example.com",
    APP_SECRET: "test-app-secret-0123456789abcdef0123",
  },
}));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
// The real signing functions; the session registry itself is mocked.
vi.mock("@/lib/agent-sessions", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent-sessions")>()),
  withConnectionSession: mocks.withConnectionSession,
  findConnectionSession: mocks.findConnectionSession,
  endConnectionSession: mocks.endConnectionSession,
}));
vi.mock("@/lib/integration-settings", () => ({
  isMcpEnabled: mocks.isMcpEnabled,
}));
vi.mock("@/lib/api-token", () => ({ resolveApiToken: mocks.resolveApiToken }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.rateLimit }));
vi.mock("@/lib/rate-limit-db", () => ({
  consumeRateLimits: mocks.consumeRateLimits,
}));
vi.mock("@/lib/services/notification-service", () => ({
  listNotifications: vi.fn(),
  markNotificationsRead: vi.fn(),
}));
vi.mock("@/lib/services/project-service", () => ({
  getCurrentSprint: vi.fn(),
  getListLocation: vi.fn(),
  listLists: vi.fn(),
  listMembers: vi.fn(),
  listProjects: vi.fn(),
}));
// Constants come from the real modules, so a renamed or reworded one cannot
// drift from a hand-copied value here; only the functions are replaced.
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/services/project-create-service", async (orig) => ({
  ...(await orig<typeof import("@/lib/services/project-create-service")>()),
  createProject: vi.fn(),
  createList: vi.fn(),
}));
vi.mock("@/lib/services/status-service", async (orig) => ({
  ...(await orig<typeof import("@/lib/services/status-service")>()),
  listStatuses: vi.fn(),
  createStatus: vi.fn(),
  updateStatus: vi.fn(),
  reorderStatuses: vi.fn(),
  deleteStatus: vi.fn(),
}));
vi.mock("@/lib/storage", () => ({ MAX_FILE_SIZE: 10 * 1024 * 1024 }));
vi.mock("@/lib/services/task-context", async (orig) => ({
  ...(await orig<typeof import("@/lib/services/task-context")>()),
  resolveTaskContext: vi.fn(),
}));
vi.mock("@/lib/services/comment-service", async (orig) => ({
  ...(await orig<typeof import("@/lib/services/comment-service")>()),
  createComment: mocks.createComment,
}));
vi.mock("@/lib/services/attachment-service", () => ({
  checkUploadAccess: vi.fn(),
  storeUploadedBytes: vi.fn(),
  deleteStoredFiles: vi.fn(),
  uploadAttachment: vi.fn(),
  readAttachment: vi.fn(),
  safeStorageName: (name: string) => name,
}));
vi.mock("@/lib/services/task-service", () => ({
  listWorkspaces: mocks.listWorkspaces,
  listMyTasks: vi.fn(),
  searchTasks: vi.fn(),
  getTask: vi.fn(),
  listTaskStatuses: vi.fn(),
  setTaskStatus: vi.fn(),
  completeTask: vi.fn(),
  assignTask: vi.fn(),
}));

import { DELETE, GET, POST } from "@/app/api/mcp/route";
import { newConnectionId, verifyConnectionId } from "@/lib/agent-sessions";

const actor: Actor = {
  userId: "u1",
  name: "Dana",
  email: "dana@example.com",
  source: "mcp",
  tokenId: "tok1",
  scope: "write",
  workspaceId: null,
};

const sessionActor: Actor = {
  ...actor,
  session: {
    id: "se1",
    name: "Dana laptop · 3fa2",
    label: null,
    parentAgentId: null,
    hasWritten: false,
  },
};

const MCP_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
  Authorization: "Bearer kbn_validtoken",
};

function post(
  body: unknown,
  headers: Record<string, string> = {},
  rawBody?: string
) {
  return POST(
    new Request("https://app.example.com/api/mcp", {
      method: "POST",
      headers: { ...MCP_HEADERS, ...headers },
      body: rawBody ?? JSON.stringify(body),
    })
  );
}

function del(headers: Record<string, string> = {}, withToken = true) {
  return DELETE(
    new Request("https://app.example.com/api/mcp", {
      method: "DELETE",
      headers: {
        ...(withToken ? { Authorization: "Bearer kbn_validtoken" } : {}),
        ...headers,
      },
    })
  );
}

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "test", version: "1.0.0" },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  mocks.isMcpEnabled.mockResolvedValue(true);
  mocks.resolveApiToken.mockResolvedValue(actor);
  mocks.withConnectionSession.mockResolvedValue(sessionActor);
  mocks.findConnectionSession.mockResolvedValue(sessionActor);
  mocks.endConnectionSession.mockResolvedValue({ ok: true, ended: true });
  mocks.rateLimit.mockReturnValue({ ok: true, retryAfter: 0 });
  mocks.consumeRateLimits.mockImplementation(
    async (checks: { key: string }[]) =>
      checks.map((c) => ({ key: c.key, ok: true, retryAfter: 0 }))
  );
});

describe("/api/mcp checks", () => {
  it("returns 404 when MCP is switched off", async () => {
    mocks.isMcpEnabled.mockResolvedValue(false);
    const res = await post(INITIALIZE);
    expect(res.status).toBe(404);
    expect(mocks.resolveApiToken).not.toHaveBeenCalled();
  });

  it("returns 403 for a foreign Origin", async () => {
    const res = await post(INITIALIZE, { Origin: "https://evil.example.com" });
    expect(res.status).toBe(403);
    expect(mocks.resolveApiToken).not.toHaveBeenCalled();
    const garbage = await post(INITIALIZE, { Origin: "null" });
    expect(garbage.status).toBe(403);
  });

  it("allows our own Origin and a request without one", async () => {
    const own = await post(INITIALIZE, { Origin: "https://app.example.com" });
    expect(own.status).toBe(200);
    const none = await post(INITIALIZE);
    expect(none.status).toBe(200);
  });

  it("returns 413 for a declared body over 40 MB", async () => {
    const res = await post(INITIALIZE, {
      "Content-Length": String(41 * 1024 * 1024),
    });
    expect(res.status).toBe(413);
    expect(mocks.resolveApiToken).not.toHaveBeenCalled();
  });

  it("returns 413 when the streamed body goes over 40 MB", async () => {
    const chunk = new Uint8Array(8 * 1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 10) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(chunk);
      },
    });
    const res = await POST(
      new Request("https://app.example.com/api/mcp", {
        method: "POST",
        headers: MCP_HEADERS,
        body,
        // @ts-expect-error Node needs this for a streamed request body.
        duplex: "half",
      })
    );
    expect(res.status).toBe(413);
    // The reader gave up early instead of pulling everything.
    expect(sent).toBeLessThan(10);
  });

  it("returns 401 with WWW-Authenticate for a missing or bad token", async () => {
    const missing = await post(INITIALIZE, { Authorization: "" });
    expect(missing.status).toBe(401);
    expect(missing.headers.get("WWW-Authenticate")).toBe("Bearer");

    mocks.resolveApiToken.mockResolvedValue(null);
    const bad = await post(INITIALIZE);
    expect(bad.status).toBe(401);
    expect(bad.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(mocks.resolveApiToken).toHaveBeenCalledWith("kbn_validtoken");
  });

  it("counts the token and the user in one call, with the agreed limits", async () => {
    await post(INITIALIZE);
    expect(mocks.consumeRateLimits).toHaveBeenCalledTimes(1);
    expect(mocks.consumeRateLimits).toHaveBeenCalledWith([
      { key: "mcp:token:tok1", limit: 120, windowMs: 60_000 },
      { key: "mcp:user:u1", limit: 300, windowMs: 60_000 },
    ]);
  });

  it("returns 429 with Retry-After when the token is over its limit", async () => {
    mocks.consumeRateLimits.mockResolvedValue([
      { key: "mcp:token:tok1", ok: false, retryAfter: 42 },
      { key: "mcp:user:u1", ok: true, retryAfter: 0 },
    ]);
    const res = await post(INITIALIZE);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
  });

  it("returns 429 when the user is over their limit across tokens", async () => {
    mocks.consumeRateLimits.mockResolvedValue([
      { key: "mcp:token:tok1", ok: true, retryAfter: 0 },
      { key: "mcp:user:u1", ok: false, retryAfter: 17 },
    ]);
    const res = await post(INITIALIZE);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("17");
  });

  it("fails open when the database limiter errors, still applying the local token limit", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.consumeRateLimits.mockRejectedValue(new Error("db down"));
    const ok = await post(INITIALIZE);
    expect(ok.status).toBe(200);
    expect(mocks.rateLimit).toHaveBeenCalledWith("mcp:tok1", 120, 60_000);

    mocks.rateLimit.mockReturnValue({ ok: false, retryAfter: 9 });
    const limited = await post(INITIALIZE);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("9");
  });

  it("returns 400 for invalid JSON", async () => {
    const res = await post(undefined, {}, "{not json");
    expect(res.status).toBe(400);
  });

  it("returns 405 on GET", async () => {
    const res = GET();
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST, DELETE");
    expect(((await GET().json()) as { error: string }).error).toBeTruthy();
  });
});

describe("/api/mcp protocol", () => {
  it("answers initialize and then lists the forty-nine tools", async () => {
    const init = await post(INITIALIZE);
    expect(init.status).toBe(200);
    expect(init.headers.get("Content-Type")).toContain("application/json");
    const initBody = (await init.json()) as {
      result: {
        serverInfo: { name: string };
        capabilities: { tools: unknown };
      };
    };
    expect(initBody.result.serverInfo.name).toBe("kanbanica");
    expect(initBody.result.capabilities.tools).toBeDefined();

    // The stateless transport issues no id of its own; the route adds one.
    expect(init.headers.get("mcp-session-id")).not.toBeNull();

    const notified = await post({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notified.status).toBe(202);

    const list = await post(
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      { "Mcp-Protocol-Version": "2025-03-26" }
    );
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as {
      result: { tools: { name: string }[] };
    };
    expect(listBody.result.tools).toHaveLength(49);
    expect(listBody.result.tools.map((t) => t.name)).toContain("add_comment");
    expect(listBody.result.tools.map((t) => t.name)).toContain("list_tasks");
  });

  it("runs a tool call for the token's user", async () => {
    mocks.listWorkspaces.mockResolvedValue({
      ok: true,
      workspaces: [{ id: "w1", name: "Acme" }],
    });
    const res = await post({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_workspaces", arguments: {} },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result: { content: { text: string }[] };
    };
    expect(JSON.parse(body.result.content[0].text)).toEqual([
      { id: "w1", name: "Acme" },
    ]);
    expect(mocks.listWorkspaces).toHaveBeenCalledWith(actor);
  });

  it("requires the client to accept JSON and event streams", async () => {
    const res = await post(INITIALIZE, { Accept: "application/json" });
    expect(res.status).toBe(406);
  });
});

const TOOLS_LIST = { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} };
const CALL_LIST_WORKSPACES = {
  jsonrpc: "2.0",
  id: 3,
  method: "tools/call",
  params: { name: "list_workspaces", arguments: {} },
};

describe("/api/mcp connection sessions", () => {
  beforeEach(() => {
    mocks.listWorkspaces.mockResolvedValue({
      ok: true,
      workspaces: [{ id: "w1", name: "Acme" }],
    });
  });

  it("initialize returns a signed Mcp-Session-Id and writes nothing", async () => {
    const res = await post(INITIALIZE);
    expect(res.status).toBe(200);
    const header = res.headers.get("mcp-session-id");
    expect(header).toMatch(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{22}$/);
    expect(verifyConnectionId(header, "tok1")).toBe(header?.split(".")[0]);
    // Bound to this token.
    expect(verifyConnectionId(header, "tok2")).toBeNull();
    // The body is the transport's own answer, unchanged.
    const body = (await res.json()) as {
      result: { serverInfo: { name: string } };
    };
    expect(body.result.serverInfo.name).toBe("kanbanica");
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(mocks.withConnectionSession).not.toHaveBeenCalled();
    expect(mocks.endConnectionSession).not.toHaveBeenCalled();
  });

  it("gives every initialize its own connection id", async () => {
    const a = await post(INITIALIZE);
    const b = await post(INITIALIZE);
    expect(a.headers.get("mcp-session-id")).not.toBe(
      b.headers.get("mcp-session-id")
    );
  });

  it("does not hand out an id when initialize fails", async () => {
    const res = await post(INITIALIZE, { Accept: "application/json" });
    expect(res.status).toBe(406);
    expect(res.headers.get("mcp-session-id")).toBeNull();
  });

  it("tools/list with the session header succeeds on the stateless transport", async () => {
    const id = newConnectionId("tok1");
    const res = await post(TOOLS_LIST, {
      "Mcp-Session-Id": id,
      "Mcp-Protocol-Version": "2025-03-26",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { tools: unknown[] } };
    expect(body.result.tools).toHaveLength(49);
    // Listing tools never creates a session.
    expect(mocks.withConnectionSession).not.toHaveBeenCalled();
    // An id the transport knows nothing about is passed through, not refused.
    const unknown = await post(TOOLS_LIST, {
      "Mcp-Session-Id": "whatever",
      "Mcp-Protocol-Version": "2025-03-26",
    });
    expect(unknown.status).toBe(200);
  });

  it("a tools/call with a valid header runs with the connection session", async () => {
    const id = newConnectionId("tok1");
    const res = await post(CALL_LIST_WORKSPACES, { "Mcp-Session-Id": id });
    expect(res.status).toBe(200);
    expect(mocks.withConnectionSession).toHaveBeenCalledTimes(1);
    expect(mocks.withConnectionSession).toHaveBeenCalledWith(
      actor,
      id.split(".")[0]
    );
    expect(mocks.listWorkspaces).toHaveBeenCalledWith(sessionActor);
  });

  it("finds the tools/call inside a JSON-RPC batch", async () => {
    const id = newConnectionId("tok1");
    await post([TOOLS_LIST, CALL_LIST_WORKSPACES], { "Mcp-Session-Id": id });
    expect(mocks.withConnectionSession).toHaveBeenCalledTimes(1);
  });

  it("a tools/call without a header runs as the token, with no session", async () => {
    const res = await post(CALL_LIST_WORKSPACES);
    expect(res.status).toBe(200);
    expect(mocks.withConnectionSession).not.toHaveBeenCalled();
    expect(mocks.listWorkspaces).toHaveBeenCalledWith(actor);
  });

  it("a forged session header runs without a session", async () => {
    const real = newConnectionId("tok1");
    const [uuid, sig] = real.split(".");
    const forged = [
      `${uuid}.${"A".repeat(22)}`,
      `${crypto.randomUUID()}.${sig}`,
      newConnectionId("someone-elses-token"),
      "garbage",
      `${real}${"x".repeat(100)}`,
    ];
    for (const header of forged) {
      mocks.listWorkspaces.mockClear();
      const res = await post(CALL_LIST_WORKSPACES, {
        "Mcp-Session-Id": header,
      });
      expect(res.status).toBe(200);
      expect(mocks.listWorkspaces).toHaveBeenCalledWith(actor);
    }
    expect(mocks.withConnectionSession).not.toHaveBeenCalled();
  });

  it("the SDK client keeps the id from initialize and sends it on every later request", async () => {
    const seen: { method: string; id: string | null }[] = [];
    const route = async (input: string | URL | Request, init?: RequestInit) => {
      const req = new Request(input, init);
      seen.push({ method: req.method, id: req.headers.get("mcp-session-id") });
      if (req.method === "POST") {
        return POST(req);
      }
      if (req.method === "DELETE") {
        return DELETE(req);
      }
      return GET();
    };
    const transport = new StreamableHTTPClientTransport(
      new URL("https://app.example.com/api/mcp"),
      {
        fetch: route as typeof fetch,
        requestInit: { headers: { Authorization: "Bearer kbn_validtoken" } },
      }
    );
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(transport);
    const result = await client.callTool({
      name: "list_workspaces",
      arguments: {},
    });
    expect(result.isError).not.toBe(true);
    await transport.terminateSession();
    await client.close();

    // The first request is initialize and carries no id; every request after
    // it (the notification, the tool call, the DELETE) sends the issued one.
    expect(seen[0]).toEqual({ method: "POST", id: null });
    const issued = transport.sessionId;
    expect(issued).toBeUndefined(); // cleared by terminateSession
    const later = seen.slice(1).filter((r) => r.method !== "GET");
    expect(later.length).toBeGreaterThanOrEqual(3);
    const ids = new Set(later.map((r) => r.id));
    expect(ids.size).toBe(1);
    const id = [...ids][0];
    expect(verifyConnectionId(id, "tok1")).not.toBeNull();
    expect(later.at(-1)?.method).toBe("DELETE");
    const uuid = (id as string).split(".")[0];
    expect(mocks.withConnectionSession).toHaveBeenCalledWith(actor, uuid);
    expect(mocks.findConnectionSession).toHaveBeenCalledWith(actor, uuid);
    expect(mocks.endConnectionSession).toHaveBeenCalledTimes(1);
  });

  it("DELETE ends the connection session and returns 204", async () => {
    const id = newConnectionId("tok1");
    const res = await del({ "Mcp-Session-Id": id });
    expect(res.status).toBe(204);
    expect(mocks.findConnectionSession).toHaveBeenCalledWith(
      actor,
      id.split(".")[0]
    );
    expect(mocks.endConnectionSession).toHaveBeenCalledWith(sessionActor);
  });

  it("DELETE never creates a session: it only looks one up", async () => {
    mocks.findConnectionSession.mockResolvedValue(actor);
    const res = await del({ "Mcp-Session-Id": newConnectionId("tok1") });
    expect(res.status).toBe(204);
    expect(mocks.withConnectionSession).not.toHaveBeenCalled();
    // Nothing to end, and no session budget spent (only the request limit).
    expect(mocks.endConnectionSession).toHaveBeenCalledWith(actor);
    const keys = (
      mocks.consumeRateLimits.mock.calls as { key: string }[][][]
    ).flatMap(([checks]) => checks.map((c) => c.key));
    expect(keys.some((k) => k.startsWith("mcp:session:"))).toBe(false);
  });

  describe("when the session cannot be attached", () => {
    const callTool = (name: string, args: Record<string, unknown>) => ({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name, arguments: args },
    });

    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      mocks.withConnectionSession.mockRejectedValue(new Error("db down"));
    });

    it("refuses write tools with a fixed message, and runs nothing", async () => {
      const res = await post(callTool("add_comment", { taskId: "t1", text: "hi" }), {
        "Mcp-Session-Id": newConnectionId("tok1"),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        result: { isError: boolean; content: { text: string }[] };
      };
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toBe(
        "Could not attach this connection's agent session. Try again."
      );
      expect(mocks.createComment).not.toHaveBeenCalled();
    });

    it("still runs read tools, as the token without a session", async () => {
      const res = await post(callTool("list_workspaces", {}), {
        "Mcp-Session-Id": newConnectionId("tok1"),
      });
      expect(res.status).toBe(200);
      expect(mocks.listWorkspaces).toHaveBeenCalledWith(actor);
    });
  });

  it("DELETE with a missing or forged header returns 204 and ends nothing", async () => {
    expect((await del()).status).toBe(204);
    expect(
      (await del({ "Mcp-Session-Id": newConnectionId("other") })).status
    ).toBe(204);
    expect(mocks.withConnectionSession).not.toHaveBeenCalled();
    expect(mocks.endConnectionSession).not.toHaveBeenCalled();
  });

  it("DELETE without a token returns 401", async () => {
    const res = await del({ "Mcp-Session-Id": newConnectionId("tok1") }, false);
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(mocks.endConnectionSession).not.toHaveBeenCalled();
  });

  it("DELETE checks the switch, the origin and the token in that order", async () => {
    mocks.isMcpEnabled.mockResolvedValue(false);
    expect((await del()).status).toBe(404);
    mocks.isMcpEnabled.mockResolvedValue(true);
    expect((await del({ Origin: "https://evil.example.com" })).status).toBe(
      403
    );
    expect(mocks.resolveApiToken).not.toHaveBeenCalled();
    mocks.resolveApiToken.mockResolvedValue(null);
    expect((await del()).status).toBe(401);
  });
});
