import { beforeEach, describe, expect, it, vi } from "vitest";

// The binding actions are thin: a session (else "Unauthorized"), a web actor for
// the service, and an audit row for the four secret-bearing writes. The service
// holds the permission checks and has its own tests.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  audit: vi.fn(),
  listRepoBindings: vi.fn(),
  connectRepository: vi.fn(),
  regenerateWebhookSecret: vi.fn(),
  revokePreviousSecret: vi.fn(),
  setAutoStatus: vi.fn(),
  removeRepository: vi.fn(),
  setCardKeyPrefix: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/services/git-binding-service", () => ({
  listRepoBindings: h.listRepoBindings,
  connectRepository: h.connectRepository,
  regenerateWebhookSecret: h.regenerateWebhookSecret,
  revokePreviousSecret: h.revokePreviousSecret,
  setAutoStatus: h.setAutoStatus,
  removeRepository: h.removeRepository,
  setCardKeyPrefix: h.setCardKeyPrefix,
}));

import {
  connectRepositoryAction,
  listRepoBindingsAction,
  regenerateWebhookSecretAction,
  removeRepositoryAction,
  revokePreviousSecretAction,
  setAutoStatusAction,
  setCardKeyPrefixAction,
} from "@/app/actions/git-integration";

const SECRET = "s3cr3t-value-that-must-never-be-audited-0123456789";
const session = { user: { id: "u1", name: "Dana", email: "dana@example.com" } };
const view = {
  id: "b1",
  repoFullName: "acme/web",
  autoStatus: true,
  webhookUrl: "https://kanban.test/api/integrations/github/b1/webhook",
  lastDeliveryAt: null,
  secretReadable: true,
  previousSecretActiveUntil: null,
  createdAt: "2026-12-05T12:00:00.000Z",
};

const calls: [string, () => Promise<unknown>][] = [
  ["listRepoBindingsAction", () => listRepoBindingsAction("ws-1")],
  [
    "connectRepositoryAction",
    () => connectRepositoryAction("ws-1", "acme/web"),
  ],
  ["regenerateWebhookSecretAction", () => regenerateWebhookSecretAction("b1")],
  ["revokePreviousSecretAction", () => revokePreviousSecretAction("b1")],
  ["setAutoStatusAction", () => setAutoStatusAction("b1", false)],
  ["removeRepositoryAction", () => removeRepositoryAction("b1")],
  ["setCardKeyPrefixAction", () => setCardKeyPrefixAction("ws-1", "KAN")],
];

beforeEach(() => {
  for (const fn of Object.values(h)) {
    fn.mockReset();
  }
  h.getSession.mockResolvedValue(session);
  h.listRepoBindings.mockResolvedValue({ ok: true, bindings: [view] });
  h.connectRepository.mockResolvedValue({
    ok: true,
    binding: view,
    secret: SECRET,
  });
  h.regenerateWebhookSecret.mockResolvedValue({
    ok: true,
    secret: SECRET,
    previousActiveUntil: "2026-12-06T12:00:00.000Z",
    repo: "acme/web",
  });
  h.revokePreviousSecret.mockResolvedValue({ ok: true, repo: "acme/web" });
  h.setAutoStatus.mockResolvedValue({ ok: true });
  h.removeRepository.mockResolvedValue({ ok: true, repo: "acme/web" });
  h.setCardKeyPrefix.mockResolvedValue({ ok: true, prefix: "KAN" });
});

describe("git integration actions", () => {
  it("each action is Unauthorized without a session", async () => {
    h.getSession.mockResolvedValue(null);
    for (const [, call] of calls) {
      expect(await call()).toEqual({ error: "Unauthorized" });
    }
    for (const name of [
      "listRepoBindings",
      "connectRepository",
      "regenerateWebhookSecret",
      "revokePreviousSecret",
      "setAutoStatus",
      "removeRepository",
      "setCardKeyPrefix",
    ] as const) {
      expect(h[name]).not.toHaveBeenCalled();
    }
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("each action passes a web actor for the signed-in user and the caller's ids", async () => {
    const actor = expect.objectContaining({
      userId: "u1",
      source: "web",
      scope: "write",
      workspaceId: null,
    });
    await listRepoBindingsAction("ws-1");
    expect(h.listRepoBindings).toHaveBeenCalledWith(actor, "ws-1");
    await connectRepositoryAction("ws-1", "acme/web");
    expect(h.connectRepository).toHaveBeenCalledWith(actor, "ws-1", "acme/web");
    await regenerateWebhookSecretAction("b1");
    expect(h.regenerateWebhookSecret).toHaveBeenCalledWith(actor, "b1");
    await revokePreviousSecretAction("b1");
    expect(h.revokePreviousSecret).toHaveBeenCalledWith(actor, "b1");
    await setAutoStatusAction("b1", false);
    expect(h.setAutoStatus).toHaveBeenCalledWith(actor, "b1", false);
    await removeRepositoryAction("b1");
    expect(h.removeRepository).toHaveBeenCalledWith(actor, "b1");
    await setCardKeyPrefixAction("ws-1", "KAN");
    expect(h.setCardKeyPrefix).toHaveBeenCalledWith(actor, "ws-1", "KAN");
    await setCardKeyPrefixAction("ws-1", null);
    expect(h.setCardKeyPrefix).toHaveBeenLastCalledWith(actor, "ws-1", null);
  });

  it("malformed input is refused before the service is called", async () => {
    expect(await connectRepositoryAction("", "acme/web")).toEqual({
      error: "Invalid request",
    });
    expect(await connectRepositoryAction("ws-1", "a".repeat(301))).toEqual({
      error: "Invalid request",
    });
    expect(
      await setAutoStatusAction("b1", "yes" as unknown as boolean)
    ).toEqual({ error: "Invalid request" });
    expect(
      await setCardKeyPrefixAction("ws-1", 5 as unknown as string)
    ).toEqual({ error: "Invalid request" });
    expect(
      await regenerateWebhookSecretAction(undefined as unknown as string)
    ).toEqual({ error: "Invalid request" });
    expect(h.connectRepository).not.toHaveBeenCalled();
    expect(h.setAutoStatus).not.toHaveBeenCalled();
    expect(h.setCardKeyPrefix).not.toHaveBeenCalled();
    expect(h.regenerateWebhookSecret).not.toHaveBeenCalled();
  });

  it("connect and regenerate return the secret to the caller, once", async () => {
    expect(await connectRepositoryAction("ws-1", "acme/web")).toEqual({
      ok: true,
      binding: view,
      secret: SECRET,
    });
    // `repo` is for the audit row only.
    expect(await regenerateWebhookSecretAction("b1")).toEqual({
      ok: true,
      secret: SECRET,
      previousActiveUntil: "2026-12-06T12:00:00.000Z",
    });
  });

  it("audits connect, regenerate, revoke-previous and remove, never with the secret", async () => {
    await connectRepositoryAction("ws-1", "acme/web");
    await regenerateWebhookSecretAction("b1");
    await revokePreviousSecretAction("b1");
    await removeRepositoryAction("b1");

    expect(h.audit.mock.calls.map(([input]) => input.action)).toEqual([
      "github.binding.connected",
      "github.binding.secret_regenerated",
      "github.binding.previous_secret_revoked",
      "github.binding.removed",
    ]);
    for (const [input] of h.audit.mock.calls) {
      expect(input).toMatchObject({
        actorId: "u1",
        actorEmail: "dana@example.com",
        entityId: "b1",
        entityType: "git_repository_link",
        metadata: { repo: "acme/web" },
      });
      expect(JSON.stringify(input)).not.toContain(SECRET);
    }
  });

  it("does not audit a refused write, a toggle or a prefix change", async () => {
    h.connectRepository.mockResolvedValue({ error: "Forbidden" });
    h.regenerateWebhookSecret.mockResolvedValue({ error: "Forbidden" });
    h.revokePreviousSecret.mockResolvedValue({ error: "Forbidden" });
    h.removeRepository.mockResolvedValue({ error: "Forbidden" });
    await connectRepositoryAction("ws-1", "acme/web");
    await regenerateWebhookSecretAction("b1");
    await revokePreviousSecretAction("b1");
    await removeRepositoryAction("b1");
    await setAutoStatusAction("b1", true);
    await setCardKeyPrefixAction("ws-1", "KAN");
    expect(h.audit).not.toHaveBeenCalled();
  });
});
