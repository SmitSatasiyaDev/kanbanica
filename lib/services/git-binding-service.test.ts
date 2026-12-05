import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A small hand-built db: selects and `.returning()` results come from queues, and
// every write is recorded with its values, set and where. A WHERE is never
// evaluated, so the guards are asserted by rendering them to SQL.

type Write = {
  op: "insert" | "update" | "delete";
  table: unknown;
  values?: Record<string, unknown>;
  set?: Record<string, unknown>;
  where?: unknown;
  conflict?: unknown;
  inTx: boolean;
};
type Select = {
  table: unknown;
  lock?: string;
  where?: unknown;
  inTx: boolean;
};

const h = vi.hoisted(() => ({
  env: {
    APP_SECRET: "test-app-secret-0123456789abcdef0123",
    APP_URL: "https://kanban.test/",
  } as Record<string, string>,
  selectQueue: [] as unknown[][],
  returningQueue: [] as unknown[][],
  writes: [] as Write[],
  selects: [] as Select[],
  inTx: false,
  roles: {} as Record<string, string | null>,
  switchOn: true,
  actorWorkspaceRole: vi.fn(),
  isGithubWebhooksEnabled: vi.fn(),
  consumeRateLimits: vi.fn(),
  refreshWorkspace: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ env: h.env }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/rate-limit-db", () => ({
  consumeRateLimits: h.consumeRateLimits,
}));
vi.mock("@/lib/integration-settings", () => ({
  isGithubWebhooksEnabled: h.isGithubWebhooksEnabled,
}));
vi.mock("@/lib/services/actor-access", () => ({
  actorWorkspaceRole: h.actorWorkspaceRole,
}));
vi.mock("@/lib/db", () => {
  function selectChain() {
    const rows = h.selectQueue.shift() ?? [];
    const call: Select = { table: undefined, inTx: h.inTx };
    h.selects.push(call);
    const chain: Record<string, unknown> = {};
    for (const m of ["leftJoin", "innerJoin", "orderBy", "limit"]) {
      chain[m] = () => chain;
    }
    chain.where = (w: unknown) => {
      call.where = w;
      return chain;
    };
    chain.from = (table: unknown) => {
      call.table = table;
      return chain;
    };
    chain.for = (mode: string) => {
      call.lock = mode;
      return chain;
    };
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (
      resolve: (v: unknown) => unknown,
      reject?: (e: unknown) => unknown
    ) => Promise.resolve(rows).then(resolve, reject);
    return chain;
  }
  function writeChain(op: Write["op"]) {
    return (table: unknown) => {
      const write: Write = { op, table, inTx: h.inTx };
      h.writes.push(write);
      const chain: Record<string, unknown> = {};
      chain.values = (v: Record<string, unknown>) => {
        write.values = v;
        return chain;
      };
      chain.set = (s: Record<string, unknown>) => {
        write.set = s;
        return chain;
      };
      chain.where = (w: unknown) => {
        write.where = w;
        return chain;
      };
      chain.onConflictDoNothing = () => {
        write.conflict = "nothing";
        return chain;
      };
      chain.returning = () => Promise.resolve(h.returningQueue.shift() ?? []);
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (
        resolve: (v: unknown) => unknown,
        reject?: (e: unknown) => unknown
      ) => Promise.resolve(undefined).then(resolve, reject);
      return chain;
    };
  }
  const db = {
    select: selectChain,
    insert: writeChain("insert"),
    update: writeChain("update"),
    delete: writeChain("delete"),
    transaction: async (cb: (tx: unknown) => unknown) => {
      h.inTx = true;
      try {
        return await cb(db);
      } finally {
        h.inTx = false;
      }
    },
  };
  return { db };
});

import { gitRepositoryLink, gitWebhookDelivery, workspace } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import type { Actor } from "@/lib/services/actor";
import {
  CLAIM_LEASE_MS,
  claimDelivery,
  connectRepository,
  generateWebhookSecret,
  listRepoBindings,
  loadBindingForWebhook,
  regenerateWebhookSecret,
  releaseDelivery,
  removeRepository,
  revokePreviousSecret,
  SECRET_CHANGES_PER_HOUR,
  SECRET_GRACE_MS,
  setAutoStatus,
  setCardKeyPrefix,
  touchBindingDelivery,
} from "@/lib/services/git-binding-service";

const NOW = new Date("2026-12-05T12:00:00.000Z");
// Not NOW: proves claimDelivery uses the time the caller passes.
const CLAIMED_AT = new Date("2026-12-05T12:00:05.000Z");
const KEY_A = "test-app-secret-0123456789abcdef0123";
const KEY_B = "another-app-secret-0123456789abcdef";
const WEBHOOK_URL = (id: string) =>
  `https://kanban.test/api/integrations/github/${id}/webhook`;

const web = (over: Partial<Actor> = {}): Actor => ({
  userId: "u1",
  name: "Dana",
  email: "dana@example.com",
  source: "web",
  scope: "write",
  workspaceId: null,
  ...over,
});
const mcp = (over: Partial<Actor> = {}): Actor =>
  web({ source: "mcp", tokenId: "tok1", ...over });
const agent = (): Actor =>
  mcp({
    agent: {
      id: "ag1",
      name: "Bot",
      image: null,
      workspaceId: "ws-1",
      grants: {},
    },
  });

const dialect = new PgDialect();
const sqlOf = (cond: unknown) =>
  dialect.sqlToQuery(cond as Parameters<typeof dialect.sqlToQuery>[0]);

// A binding row as `select().from(gitRepositoryLink)` returns it.
const linkRow = (over: Record<string, unknown> = {}) => ({
  id: "b1",
  workspaceId: "ws-1",
  provider: "github",
  repoFullName: "acme/web",
  webhookSecretEncrypted: encryptSecret("current-secret"),
  previousSecretEncrypted: null,
  previousSecretExpiresAt: null,
  autoStatus: true,
  createdBy: "u1",
  lastDeliveryAt: null,
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  updatedAt: new Date("2026-12-01T00:00:00.000Z"),
  ...over,
});

// The row loadBindingForWebhook selects (binding joined to its workspace).
const webhookRow = (over: Record<string, unknown> = {}) => ({
  id: "b1",
  workspaceId: "ws-1",
  repoFullName: "acme/web",
  autoStatus: true,
  cardKeyPrefix: "KAN",
  webhookSecretEncrypted: encryptSecret("current-secret"),
  previousSecretEncrypted: null,
  previousSecretExpiresAt: null,
  ...over,
});

const allowed = { ok: true, retryAfter: 0, key: "k" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  h.env.APP_SECRET = KEY_A;
  h.selectQueue = [];
  h.returningQueue = [];
  h.writes = [];
  h.selects = [];
  h.inTx = false;
  h.roles = { "ws-1": "ADMIN" };
  h.actorWorkspaceRole.mockReset();
  h.actorWorkspaceRole.mockImplementation(
    async (_actor: Actor, workspaceId: string) => h.roles[workspaceId] ?? null
  );
  h.isGithubWebhooksEnabled.mockReset();
  h.isGithubWebhooksEnabled.mockResolvedValue(true);
  h.consumeRateLimits.mockReset();
  h.consumeRateLimits.mockResolvedValue([allowed]);
  h.refreshWorkspace.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("generateWebhookSecret", () => {
  it("is 43 URL-safe characters and differs each time", () => {
    const a = generateWebhookSecret();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(generateWebhookSecret()).not.toBe(a);
  });
});

describe("connectRepository", () => {
  it("connect stores only ciphertext and returns the secret once", async () => {
    h.selectQueue = [[{ id: "ws-1" }], []];

    const result = await connectRepository(web(), "ws-1", "Acme/Web");

    if (!("ok" in result)) {
      throw new Error(`unexpected: ${result.error}`);
    }
    expect(result.secret).toMatch(/^[A-Za-z0-9_-]{43}$/u);

    const insert = h.writes.find((w) => w.op === "insert");
    expect(insert?.table).toBe(gitRepositoryLink);
    const stored = insert?.values?.webhookSecretEncrypted as string;
    expect(stored).not.toBe(result.secret);
    expect(stored).not.toContain(result.secret);
    expect(decryptSecret(stored)).toBe(result.secret);
    expect(JSON.stringify(insert?.values)).not.toContain(result.secret);
    expect(insert?.values).toMatchObject({
      workspaceId: "ws-1",
      provider: "github",
      repoFullName: "acme/web",
      autoStatus: true,
      createdBy: "u1",
      previousSecretEncrypted: null,
      previousSecretExpiresAt: null,
    });

    const view = result.binding;
    expect(view).toEqual({
      id: insert?.values?.id,
      repoFullName: "acme/web",
      autoStatus: true,
      webhookUrl: WEBHOOK_URL(view.id),
      lastDeliveryAt: null,
      secretReadable: true,
      previousSecretActiveUntil: null,
      createdAt: NOW.toISOString(),
    });
    expect(JSON.stringify(view)).not.toContain(result.secret);
    expect(JSON.stringify(view)).not.toContain(stored);
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1", [
      "/ws-1/settings/integrations",
    ]);
  });

  it("takes the workspace row lock before the count and the insert (PF-36)", async () => {
    h.selectQueue = [[{ id: "ws-1" }], []];

    await connectRepository(web(), "ws-1", "acme/web");

    expect(h.selects[0]).toMatchObject({
      table: workspace,
      lock: "update",
      inTx: true,
    });
    expect(h.selects[1]).toMatchObject({
      table: gitRepositoryLink,
      inTx: true,
    });
    const insert = h.writes.find((w) => w.op === "insert");
    expect(insert?.inTx).toBe(true);
  });

  it("a duplicate repository and the 21st are refused", async () => {
    h.selectQueue = [[{ id: "ws-1" }], [{ repoFullName: "acme/web" }]];
    expect(await connectRepository(web(), "ws-1", "ACME/web")).toEqual({
      error: "That repository is already connected to this workspace.",
    });

    const twenty = Array.from({ length: 20 }, (_, i) => ({
      repoFullName: `acme/repo-${i}`,
    }));
    h.selectQueue = [[{ id: "ws-1" }], twenty];
    expect(await connectRepository(web(), "ws-1", "acme/web")).toEqual({
      error: "A workspace can connect at most 20 repositories.",
    });
    expect(h.writes.filter((w) => w.op === "insert")).toEqual([]);

    // The 20th is still allowed.
    h.selectQueue = [[{ id: "ws-1" }], twenty.slice(0, 19)];
    expect("ok" in (await connectRepository(web(), "ws-1", "acme/web"))).toBe(
      true
    );
  });

  it("accepts a repository URL and refuses other input", async () => {
    h.selectQueue = [[{ id: "ws-1" }], []];
    const ok = await connectRepository(
      web(),
      "ws-1",
      "https://github.com/Acme/Web.git"
    );
    expect("ok" in ok && ok.binding.repoFullName).toBe("acme/web");

    expect(await connectRepository(web(), "ws-1", "acme web")).toEqual({
      error: "Enter the repository as owner/name, for example acme/web.",
    });
  });

  it("consumes github-secret:<userId> before generating, and fails closed", async () => {
    h.selectQueue = [[{ id: "ws-1" }], []];
    await connectRepository(web({ userId: "u9" }), "ws-1", "acme/web");
    expect(h.consumeRateLimits).toHaveBeenCalledWith([
      {
        key: "github-secret:u9",
        limit: SECRET_CHANGES_PER_HOUR,
        windowMs: 3_600_000,
      },
    ]);
    expect(SECRET_CHANGES_PER_HOUR).toBe(20);

    h.writes = [];
    h.consumeRateLimits.mockResolvedValue([{ ...allowed, ok: false }]);
    expect(await connectRepository(web(), "ws-1", "acme/web")).toEqual({
      error: "Too many secret changes. Try again later.",
    });
    h.consumeRateLimits.mockRejectedValue(new Error("db down"));
    expect(await connectRepository(web(), "ws-1", "acme/web")).toEqual({
      error: "Too many secret changes. Try again later.",
    });
    expect(h.writes).toEqual([]);
  });
});

describe("regenerateWebhookSecret", () => {
  it("regenerate keeps the old secret for 24 hours and revoke ends it", async () => {
    const row = linkRow();
    h.selectQueue = [[row], [row]];

    const result = await regenerateWebhookSecret(web(), "b1");

    if (!("ok" in result)) {
      throw new Error(`unexpected: ${result.error}`);
    }
    // The binding row is locked while it is read and rewritten.
    expect(h.selects[1]).toMatchObject({
      table: gitRepositoryLink,
      lock: "update",
      inTx: true,
    });
    const update = h.writes.find((w) => w.op === "update");
    expect(update?.table).toBe(gitRepositoryLink);
    expect(update?.set?.previousSecretEncrypted).toBe(
      row.webhookSecretEncrypted
    );
    expect(update?.set?.previousSecretExpiresAt).toEqual(
      new Date(NOW.getTime() + SECRET_GRACE_MS)
    );
    expect(SECRET_GRACE_MS).toBe(86_400_000);
    const stored = update?.set?.webhookSecretEncrypted as string;
    expect(decryptSecret(stored)).toBe(result.secret);
    expect(result.secret).not.toBe("current-secret");
    expect(result.previousActiveUntil).toBe(
      new Date(NOW.getTime() + SECRET_GRACE_MS).toISOString()
    );
    expect(result.repo).toBe("acme/web");
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1", [
      "/ws-1/settings/integrations",
    ]);

    h.writes = [];
    h.selectQueue = [[row]];
    expect(await revokePreviousSecret(web(), "b1")).toEqual({
      ok: true,
      repo: "acme/web",
    });
    const revoke = h.writes.find((w) => w.op === "update");
    expect(revoke?.set).toMatchObject({
      previousSecretEncrypted: null,
      previousSecretExpiresAt: null,
    });
    expect(h.refreshWorkspace).toHaveBeenLastCalledWith("ws-1", [
      "/ws-1/settings/integrations",
    ]);
  });

  it("regenerating twice replaces the previous secret with the one just rotated out", async () => {
    const first = encryptSecret("second-secret");
    const row = linkRow({
      webhookSecretEncrypted: first,
      previousSecretEncrypted: encryptSecret("first-secret"),
      previousSecretExpiresAt: new Date(NOW.getTime() + 3_600_000),
    });
    h.selectQueue = [[row], [row]];

    await regenerateWebhookSecret(web(), "b1");

    const update = h.writes.find((w) => w.op === "update");
    expect(update?.set?.previousSecretEncrypted).toBe(first);
  });

  it("regenerate with an unreadable current secret clears previous instead of storing it", async () => {
    // Encrypted under KEY_A, read under KEY_B.
    const oldKeyCipher = encryptSecret("old-key-secret");
    h.env.APP_SECRET = KEY_B;
    const row = linkRow({
      webhookSecretEncrypted: oldKeyCipher,
      previousSecretEncrypted: "garbage",
      previousSecretExpiresAt: new Date(NOW.getTime() + 3_600_000),
    });
    h.selectQueue = [[row], [row]];

    const result = await regenerateWebhookSecret(web(), "b1");

    if (!("ok" in result)) {
      throw new Error(`unexpected: ${result.error}`);
    }
    const update = h.writes.find((w) => w.op === "update");
    expect(update?.set?.previousSecretEncrypted).toBeNull();
    expect(update?.set?.previousSecretExpiresAt).toBeNull();
    expect(decryptSecret(update?.set?.webhookSecretEncrypted as string)).toBe(
      result.secret
    );
    expect(result.previousActiveUntil).toBeNull();
  });

  it("refuses an unknown binding, and another workspace's binding reads as not found", async () => {
    h.selectQueue = [[]];
    expect(await regenerateWebhookSecret(web(), "nope")).toEqual({
      error: "Repository not found",
    });

    // The binding is in ws-2; the caller is an admin of ws-1 only.
    h.selectQueue = [[linkRow({ workspaceId: "ws-2" })]];
    expect(await regenerateWebhookSecret(web(), "b1")).toEqual({
      error: "Repository not found",
    });
    expect(h.writes).toEqual([]);
    expect(h.consumeRateLimits).not.toHaveBeenCalled();
  });
});

describe("loadBindingForWebhook", () => {
  it("returns both secrets inside the grace window and only the current one after it", async () => {
    const row = webhookRow({
      previousSecretEncrypted: encryptSecret("previous-secret"),
      previousSecretExpiresAt: new Date(NOW.getTime() + 1000),
    });
    h.selectQueue = [[row]];
    expect(await loadBindingForWebhook("b1")).toEqual({
      id: "b1",
      workspaceId: "ws-1",
      repoFullName: "acme/web",
      autoStatus: true,
      cardKeyPrefix: "KAN",
      secrets: ["current-secret", "previous-secret"],
    });

    vi.setSystemTime(new Date(NOW.getTime() + 1000));
    h.selectQueue = [[row]];
    const after = await loadBindingForWebhook("b1");
    expect(after).not.toBe("unreadable");
    expect(after && after !== "unreadable" && after.secrets).toEqual([
      "current-secret",
    ]);
  });

  it("an unknown binding or one in a deleting workspace is null", async () => {
    h.selectQueue = [[]];
    expect(await loadBindingForWebhook("b1")).toBeNull();

    // The query itself keeps out a workspace that is being deleted.
    const { sql, params } = sqlOf(h.selects[0].where);
    expect(sql).toContain('"git_repository_link"."id" = $');
    expect(sql).toContain('"workspace"."status" = $');
    expect(params).toEqual(expect.arrayContaining(["b1", "ACTIVE"]));
  });

  it("an undecryptable secret reads unreadable", async () => {
    const cipher = encryptSecret("old-key-secret");
    h.env.APP_SECRET = KEY_B;
    h.selectQueue = [[webhookRow({ webhookSecretEncrypted: cipher })]];
    expect(await loadBindingForWebhook("b1")).toBe("unreadable");

    h.selectQueue = [[webhookRow({ webhookSecretEncrypted: "not-a-cipher" })]];
    expect(await loadBindingForWebhook("b1")).toBe("unreadable");
  });

  it("a failing previous secret is dropped and the binding stays readable", async () => {
    const oldKeyCipher = encryptSecret("old-key-secret");
    h.env.APP_SECRET = KEY_B;
    h.selectQueue = [
      [
        webhookRow({
          webhookSecretEncrypted: encryptSecret("current-secret"),
          previousSecretEncrypted: oldKeyCipher,
          previousSecretExpiresAt: new Date(NOW.getTime() + 3_600_000),
        }),
      ],
    ];
    const result = await loadBindingForWebhook("b1");
    expect(result).not.toBe("unreadable");
    expect(result && result !== "unreadable" && result.secrets).toEqual([
      "current-secret",
    ]);
  });
});

describe("listRepoBindings", () => {
  it("lists views without any secret or ciphertext", async () => {
    const row = linkRow({
      lastDeliveryAt: new Date("2026-12-04T10:00:00.000Z"),
      previousSecretEncrypted: encryptSecret("previous-secret"),
      previousSecretExpiresAt: new Date(NOW.getTime() + 60_000),
    });
    h.selectQueue = [[row]];

    const result = await listRepoBindings(web(), "ws-1");

    expect(result).toEqual({
      ok: true,
      bindings: [
        {
          id: "b1",
          repoFullName: "acme/web",
          autoStatus: true,
          webhookUrl: WEBHOOK_URL("b1"),
          lastDeliveryAt: "2026-12-04T10:00:00.000Z",
          secretReadable: true,
          previousSecretActiveUntil: new Date(
            NOW.getTime() + 60_000
          ).toISOString(),
          createdAt: "2026-12-01T00:00:00.000Z",
        },
      ],
    });
    const json = JSON.stringify(result);
    expect(json).not.toContain("current-secret");
    expect(json).not.toContain(row.webhookSecretEncrypted);
  });

  it("an expired previous secret shows no active-until time", async () => {
    h.selectQueue = [
      [
        linkRow({
          previousSecretEncrypted: encryptSecret("previous-secret"),
          previousSecretExpiresAt: new Date(NOW.getTime() - 1),
        }),
      ],
    ];
    const result = await listRepoBindings(web(), "ws-1");
    expect("ok" in result && result.bindings[0].previousSecretActiveUntil).toBe(
      null
    );
  });

  it("secretReadable reflects the current secret only", async () => {
    const oldKeyCipher = encryptSecret("old-key-secret");
    h.env.APP_SECRET = KEY_B;
    // Current unreadable, previous readable: false.
    h.selectQueue = [
      [
        linkRow({
          webhookSecretEncrypted: oldKeyCipher,
          previousSecretEncrypted: encryptSecret("previous-secret"),
          previousSecretExpiresAt: new Date(NOW.getTime() + 60_000),
        }),
      ],
    ];
    let result = await listRepoBindings(web(), "ws-1");
    expect("ok" in result && result.bindings[0].secretReadable).toBe(false);

    // Current readable, previous unreadable: true.
    h.selectQueue = [
      [
        linkRow({
          webhookSecretEncrypted: encryptSecret("current-secret"),
          previousSecretEncrypted: oldKeyCipher,
          previousSecretExpiresAt: new Date(NOW.getTime() + 60_000),
        }),
      ],
    ];
    result = await listRepoBindings(web(), "ws-1");
    expect("ok" in result && result.bindings[0].secretReadable).toBe(true);
  });
});

describe("who may write", () => {
  const writes = (actor: Actor) => [
    () => connectRepository(actor, "ws-1", "acme/web"),
    () => regenerateWebhookSecret(actor, "b1"),
    () => revokePreviousSecret(actor, "b1"),
    () => setAutoStatus(actor, "b1", false),
    () => removeRepository(actor, "b1"),
    () => setCardKeyPrefix(actor, "ws-1", "KAN"),
    () => listRepoBindings(actor, "ws-1"),
  ];

  it("members and agents are Forbidden", async () => {
    for (const role of ["MEMBER", "GUEST"]) {
      h.roles = { "ws-1": role };
      for (const call of writes(web())) {
        h.selectQueue = [[linkRow()], [linkRow()]];
        expect(await call()).toEqual({ error: "Forbidden" });
      }
    }
    // Not a member at all: the workspace-level calls are Forbidden.
    h.roles = {};
    expect(await connectRepository(web(), "ws-1", "acme/web")).toEqual({
      error: "Forbidden",
    });
    expect(await setCardKeyPrefix(web(), "ws-1", "KAN")).toEqual({
      error: "Forbidden",
    });
    expect(h.writes).toEqual([]);
    expect(h.consumeRateLimits).not.toHaveBeenCalled();
  });

  it("a token or agent actor is Forbidden before anything is read, even an admin's", async () => {
    h.roles = { "ws-1": "OWNER" };
    for (const actor of [mcp(), agent(), mcp({ scope: "read" })]) {
      for (const call of writes(actor)) {
        expect(await call()).toEqual({ error: "Forbidden" });
      }
    }
    expect(h.selects).toEqual([]);
    expect(h.writes).toEqual([]);
    expect(h.consumeRateLimits).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });
});

describe("the platform switch", () => {
  it("switch off refuses connect and regenerate but allows remove", async () => {
    h.isGithubWebhooksEnabled.mockResolvedValue(false);
    const off = "GitHub webhooks are turned off for this instance.";

    h.selectQueue = [[{ id: "ws-1" }], []];
    expect(await connectRepository(web(), "ws-1", "acme/web")).toEqual({
      error: off,
    });
    h.selectQueue = [[linkRow()], [linkRow()]];
    expect(await regenerateWebhookSecret(web(), "b1")).toEqual({ error: off });
    expect(h.writes).toEqual([]);
    expect(h.consumeRateLimits).not.toHaveBeenCalled();

    h.selectQueue = [[linkRow()]];
    expect(await removeRepository(web(), "b1")).toEqual({
      ok: true,
      repo: "acme/web",
    });
    expect(h.writes[0]).toMatchObject({
      op: "delete",
      table: gitRepositoryLink,
    });

    // Revoking the previous secret and the auto-status toggle keep working too.
    h.writes = [];
    h.selectQueue = [[linkRow()]];
    expect(await revokePreviousSecret(web(), "b1")).toEqual({
      ok: true,
      repo: "acme/web",
    });
    h.selectQueue = [[linkRow()]];
    expect(await setAutoStatus(web(), "b1", false)).toEqual({ ok: true });
  });
});

describe("other writes", () => {
  it("setAutoStatus updates the flag and refreshes the Integrations page", async () => {
    h.selectQueue = [[linkRow()]];
    expect(await setAutoStatus(web(), "b1", false)).toEqual({ ok: true });
    const [update] = h.writes;
    expect(update).toMatchObject({ op: "update", table: gitRepositoryLink });
    expect(update.set).toMatchObject({ autoStatus: false });
    expect(sqlOf(update.where).params).toContain("b1");
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1", [
      "/ws-1/settings/integrations",
    ]);
  });

  it("removeRepository deletes the row by id and refreshes", async () => {
    h.selectQueue = [[linkRow()]];
    await removeRepository(web(), "b1");
    expect(sqlOf(h.writes[0].where).params).toContain("b1");
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1", [
      "/ws-1/settings/integrations",
    ]);
  });
});

describe("setCardKeyPrefix", () => {
  it("normalizes, stores and refreshes the layout", async () => {
    expect(await setCardKeyPrefix(web(), "ws-1", " kan ")).toEqual({
      ok: true,
      prefix: "KAN",
    });
    const [update] = h.writes;
    expect(update).toMatchObject({ op: "update", table: workspace });
    expect(update.set).toMatchObject({ cardKeyPrefix: "KAN" });
    expect(sqlOf(update.where).params).toContain("ws-1");
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1");
    // The switch is not needed: keys work without GitHub.
    expect(h.isGithubWebhooksEnabled).not.toHaveBeenCalled();
  });

  it("null and a blank string clear it; a bad prefix is refused", async () => {
    expect(await setCardKeyPrefix(web(), "ws-1", null)).toEqual({
      ok: true,
      prefix: null,
    });
    expect(h.writes[0].set).toMatchObject({ cardKeyPrefix: null });
    expect(await setCardKeyPrefix(web(), "ws-1", "  ")).toEqual({
      ok: true,
      prefix: null,
    });

    h.writes = [];
    for (const bad of ["K", "ABCDEFGHIJK", "KA1", "K N"]) {
      expect(await setCardKeyPrefix(web(), "ws-1", bad)).toEqual({
        error:
          "The card key prefix is 2 to 10 letters A to Z, for example KAN.",
      });
    }
    expect(h.writes).toEqual([]);
  });
});

describe("delivery claims", () => {
  it("claimDelivery is true once per binding and delivery", async () => {
    // A new row: the insert returns it.
    h.returningQueue = [[{ deliveryId: "d1" }]];
    expect(await claimDelivery("b1", "d1", "hash1", CLAIMED_AT)).toBe(true);
    const [insert] = h.writes;
    expect(insert).toMatchObject({
      op: "insert",
      table: gitWebhookDelivery,
      conflict: "nothing",
    });
    expect(insert.values).toMatchObject({
      repoLinkId: "b1",
      deliveryId: "d1",
      bodySha256: "hash1",
      receivedAt: CLAIMED_AT,
      completedAt: null,
    });

    // The same delivery again: the insert conflicts and no lease is stale.
    h.writes = [];
    h.returningQueue = [[], []];
    expect(await claimDelivery("b1", "d1", "hash1", CLAIMED_AT)).toBe(false);
    expect(h.writes.map((w) => w.op)).toEqual(["insert", "update"]);
  });

  it("an open claim older than 2 minutes is taken over", async () => {
    h.returningQueue = [[], [{ deliveryId: "d1" }]];
    expect(await claimDelivery("b1", "d1", "hash1", CLAIMED_AT)).toBe(true);

    expect(CLAIM_LEASE_MS).toBe(120_000);
    const [, takeover] = h.writes;
    expect(takeover).toMatchObject({ op: "update", table: gitWebhookDelivery });
    // The lease the caller now holds is the time it passed in.
    expect(takeover.set).toEqual({ receivedAt: CLAIMED_AT });
    const { sql, params } = sqlOf(takeover.where);
    // Only this binding, only an unfinished claim, only a stale one.
    expect(sql).toContain('"git_webhook_delivery"."repo_link_id" = $');
    expect(sql).toContain('"git_webhook_delivery"."completed_at" is null');
    expect(sql).toContain('"git_webhook_delivery"."received_at" < $');
    expect(sql).toContain('"git_webhook_delivery"."delivery_id" = $');
    // The same body under another delivery id is a replay, never a takeover.
    expect(sql).not.toContain("body_sha256");
    expect(params).toContain("b1");
    expect(params).toContain("d1");
    expect(params).toContain(
      new Date(CLAIMED_AT.getTime() - CLAIM_LEASE_MS).toISOString()
    );
  });

  it("releaseDelivery deletes only the unfinished claim whose lease the caller holds", async () => {
    await releaseDelivery("b1", "d1", CLAIMED_AT);
    const [del] = h.writes;
    expect(del).toMatchObject({ op: "delete", table: gitWebhookDelivery });
    const { sql, params } = sqlOf(del.where);
    expect(sql).toContain('"git_webhook_delivery"."repo_link_id" = $');
    expect(sql).toContain('"git_webhook_delivery"."delivery_id" = $');
    expect(sql).toContain('"git_webhook_delivery"."completed_at" is null');
    // A slow failing request must not free a lease another request took over:
    // the takeover rewrote received_at, so the old holder's time no longer matches.
    expect(sql).toContain('"git_webhook_delivery"."received_at" = $');
    expect(params).toEqual(
      expect.arrayContaining(["b1", "d1", CLAIMED_AT.toISOString()])
    );
  });

  it("touchBindingDelivery records the time, and completes the delivery when given its id", async () => {
    const at = new Date("2026-12-05T11:59:00.000Z");
    await touchBindingDelivery("b1", at);
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]).toMatchObject({
      op: "update",
      table: gitRepositoryLink,
    });
    // Telemetry only: no updated_at, like api_token.last_used_at.
    expect(h.writes[0].set).toEqual({ lastDeliveryAt: at });
    // Telemetry, like api_token.last_used_at: no workspace refresh.
    expect(h.refreshWorkspace).not.toHaveBeenCalled();

    h.writes = [];
    await touchBindingDelivery("b1", at, "d1");
    expect(h.writes.map((w) => w.table)).toEqual([
      gitRepositoryLink,
      gitWebhookDelivery,
    ]);
    expect(h.writes[1].set).toEqual({ completedAt: at });
    expect(sqlOf(h.writes[1].where).params).toEqual(
      expect.arrayContaining(["b1", "d1"])
    );
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });
});

describe("logging", () => {
  it("the secret is never logged", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map(
      (m) => vi.spyOn(console, m).mockImplementation(() => undefined)
    );

    h.selectQueue = [[{ id: "ws-1" }], []];
    const connected = await connectRepository(web(), "ws-1", "acme/web");
    const row = linkRow();
    h.selectQueue = [[row], [row]];
    const regenerated = await regenerateWebhookSecret(web(), "b1");
    h.selectQueue = [[webhookRow()]];
    await loadBindingForWebhook("b1");
    h.selectQueue = [[row]];
    await listRepoBindings(web(), "ws-1");
    // An unreadable binding logs nothing either.
    h.env.APP_SECRET = KEY_B;
    h.selectQueue = [[webhookRow()]];
    await loadBindingForWebhook("b1");

    const secrets = [
      "current-secret",
      "ok" in connected ? connected.secret : "",
      "ok" in regenerated ? regenerated.secret : "",
    ];
    const logged = spies
      .flatMap((s) => s.mock.calls)
      .map((c) => JSON.stringify(c));
    for (const secret of secrets) {
      expect(secret.length).toBeGreaterThan(10);
      for (const line of logged) {
        expect(line).not.toContain(secret);
      }
    }
    for (const line of logged) {
      expect(line).not.toContain(row.webhookSecretEncrypted);
    }
  });
});
