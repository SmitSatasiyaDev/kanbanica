import { beforeEach, describe, expect, it, vi } from "vitest";

// The web link actions are thin: they build the web actor from the session and
// hand the ids to the link service, which owns every permission rule. These
// tests pin that wiring.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  linkTasks: vi.fn(),
  unlinkTasks: vi.fn(),
  addExternalLink: vi.fn(),
  updateExternalLink: vi.fn(),
  removeExternalLink: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/services/task-link-service", () => ({
  linkTasks: h.linkTasks,
  unlinkTasks: h.unlinkTasks,
  addExternalLink: h.addExternalLink,
  updateExternalLink: h.updateExternalLink,
  removeExternalLink: h.removeExternalLink,
}));

import {
  addExternalLinkAction,
  addTaskLinkAction,
  removeExternalLinkAction,
  removeTaskLinkAction,
  updateExternalLinkAction,
} from "@/app/actions/task-link";

const webActor = {
  userId: "user-1",
  name: "Mallory",
  email: "m@example.com",
  source: "web",
  scope: "write",
  workspaceId: null,
};

const link = {
  id: "e1",
  kind: "pull_request" as const,
  url: "https://github.com/o/r/pull/1",
  title: null,
  state: null,
  provider: "github" as const,
  label: "o/r#1",
  createdAt: "2026-12-01T10:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  h.getSession.mockResolvedValue({
    user: { id: "user-1", name: "Mallory", email: "m@example.com" },
  });
  h.linkTasks.mockResolvedValue({ ok: true, changed: true });
  h.unlinkTasks.mockResolvedValue({ ok: true, changed: true });
  h.addExternalLink.mockResolvedValue({ ok: true, created: true, link });
  h.updateExternalLink.mockResolvedValue({ ok: true, link });
  h.removeExternalLink.mockResolvedValue({ ok: true, changed: true });
});

describe("task link actions", () => {
  it("each action is Unauthorized without a session", async () => {
    h.getSession.mockResolvedValue(null);

    const results = await Promise.all([
      addTaskLinkAction("t1", "t2", "relates_to"),
      removeTaskLinkAction("t1", "t2", "relates_to"),
      addExternalLinkAction("t1", { url: "https://example.com" }),
      updateExternalLinkAction("e1", { title: "x" }),
      removeExternalLinkAction("t1", "e1"),
    ]);

    for (const res of results) {
      expect(res).toEqual({ error: "Unauthorized" });
    }
    expect(h.linkTasks).not.toHaveBeenCalled();
    expect(h.unlinkTasks).not.toHaveBeenCalled();
    expect(h.addExternalLink).not.toHaveBeenCalled();
    expect(h.updateExternalLink).not.toHaveBeenCalled();
    expect(h.removeExternalLink).not.toHaveBeenCalled();
  });

  it("passes the web actor and the ids through", async () => {
    expect(await addTaskLinkAction("t1", "t2", "duplicate_of")).toEqual({
      ok: true,
    });
    expect(h.linkTasks).toHaveBeenCalledWith(webActor, {
      taskId: "t1",
      targetTaskId: "t2",
      type: "duplicate_of",
    });

    expect(await removeTaskLinkAction("t1", "t2", "relates_to")).toEqual({
      ok: true,
    });
    expect(h.unlinkTasks).toHaveBeenCalledWith(webActor, {
      taskId: "t1",
      targetTaskId: "t2",
      type: "relates_to",
    });

    expect(
      await addExternalLinkAction("t1", {
        url: "https://github.com/o/r/pull/1",
        kind: "pull_request",
        title: "Fix",
        state: "open",
      })
    ).toEqual({ ok: true, link });
    expect(h.addExternalLink).toHaveBeenCalledWith(webActor, "t1", {
      url: "https://github.com/o/r/pull/1",
      kind: "pull_request",
      title: "Fix",
      state: "open",
    });

    expect(
      await updateExternalLinkAction("e1", { title: null, state: "merged" })
    ).toEqual({ ok: true });
    expect(h.updateExternalLink).toHaveBeenCalledWith(webActor, "e1", {
      title: null,
      state: "merged",
    });

    expect(await removeExternalLinkAction("t1", "e1")).toEqual({ ok: true });
    expect(h.removeExternalLink).toHaveBeenCalledWith(webActor, "t1", {
      linkId: "e1",
    });
  });

  it("returns the service's error as { error }", async () => {
    h.linkTasks.mockResolvedValue({ error: "Target task not found" });
    h.unlinkTasks.mockResolvedValue({ error: "Forbidden" });
    h.addExternalLink.mockResolvedValue({
      error: "A task can have at most 50 external links.",
    });
    h.updateExternalLink.mockResolvedValue({
      error: "External link not found",
    });
    h.removeExternalLink.mockResolvedValue({ error: "Task not found" });

    expect(await addTaskLinkAction("t1", "t2", "relates_to")).toEqual({
      error: "Target task not found",
    });
    expect(await removeTaskLinkAction("t1", "t2", "relates_to")).toEqual({
      error: "Forbidden",
    });
    expect(
      await addExternalLinkAction("t1", { url: "https://example.com" })
    ).toEqual({ error: "A task can have at most 50 external links." });
    expect(await updateExternalLinkAction("e1", {})).toEqual({
      error: "External link not found",
    });
    expect(await removeExternalLinkAction("t1", "e1")).toEqual({
      error: "Task not found",
    });
  });

  it("an unchanged link is still ok", async () => {
    h.linkTasks.mockResolvedValue({ ok: true, changed: false });
    expect(await addTaskLinkAction("t1", "t2", "relates_to")).toEqual({
      ok: true,
    });
    h.removeExternalLink.mockResolvedValue({ ok: true, changed: false });
    expect(await removeExternalLinkAction("t1", "e1")).toEqual({ ok: true });
  });

  it("refuses a url or title that is not a string, without a TypeError", async () => {
    for (const url of [undefined, null, 5, { toString: () => "x" }]) {
      expect(await addExternalLinkAction("t1", { url: url as never })).toEqual({
        error: "Invalid link.",
      });
    }
    for (const title of [5, {}, ["x"]]) {
      expect(
        await addExternalLinkAction("t1", {
          url: "https://example.com",
          title: title as never,
        })
      ).toEqual({ error: "Invalid link." });
      expect(
        await updateExternalLinkAction("e1", { title: title as never })
      ).toEqual({ error: "Invalid link." });
    }
    expect(h.addExternalLink).not.toHaveBeenCalled();
    expect(h.updateExternalLink).not.toHaveBeenCalled();

    // A null title clears it on update, and no title is fine on add.
    expect(await updateExternalLinkAction("e1", { title: null })).toEqual({
      ok: true,
    });
    expect(
      await addExternalLinkAction("t1", { url: "https://example.com" })
    ).toMatchObject({ ok: true });
  });

  it("refuses a link kind, external kind or state a client invented", async () => {
    // Blockers have their own web actions; a crafted "blocks" must not reach
    // the service through this one.
    expect(await addTaskLinkAction("t1", "t2", "blocks" as never)).toEqual({
      error: "Invalid link.",
    });
    expect(
      await removeTaskLinkAction("t1", "t2", "blocked_by" as never)
    ).toEqual({ error: "Invalid link." });
    expect(
      await addExternalLinkAction("t1", {
        url: "https://example.com",
        kind: "nope" as never,
      })
    ).toEqual({ error: "Invalid link." });
    expect(
      await addExternalLinkAction("t1", {
        url: "https://example.com",
        state: "nope" as never,
      })
    ).toEqual({ error: "Invalid link." });
    expect(
      await updateExternalLinkAction("e1", { state: "nope" as never })
    ).toEqual({ error: "Invalid link." });
    expect(h.linkTasks).not.toHaveBeenCalled();
    expect(h.unlinkTasks).not.toHaveBeenCalled();
    expect(h.addExternalLink).not.toHaveBeenCalled();
    expect(h.updateExternalLink).not.toHaveBeenCalled();
  });
});
