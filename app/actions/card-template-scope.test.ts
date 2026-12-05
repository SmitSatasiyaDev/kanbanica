import { beforeEach, describe, expect, it, vi } from "vitest";

// The card template actions are thin: they build the web actor from the session
// and hand the input to the service, which owns every permission rule.
const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  listCardTemplates: vi.fn(),
  saveCardTemplate: vi.fn(),
  deleteCardTemplate: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/services/card-template-service", () => ({
  listCardTemplates: h.listCardTemplates,
  saveCardTemplate: h.saveCardTemplate,
  deleteCardTemplate: h.deleteCardTemplate,
}));

import {
  deleteCardTemplateAction,
  listCardTemplatesAction,
  saveCardTemplateAction,
} from "@/app/actions/card-template";

const input = {
  workspaceId: "ws-1",
  projectId: "sp-1",
  type: "bug" as const,
  name: "Bug",
  body: null,
  requiredSections: [],
  requiredFields: [],
  enforce: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.getSession.mockResolvedValue({
    user: { id: "user-1", name: "Mallory", email: "m@example.com" },
  });
  h.listCardTemplates.mockResolvedValue({ ok: true, templates: [] });
  h.saveCardTemplate.mockResolvedValue({ ok: true, template: {} });
  h.deleteCardTemplate.mockResolvedValue({ ok: true });
});

describe("card template actions", () => {
  it("each action is Unauthorized without a session", async () => {
    h.getSession.mockResolvedValue(null);

    const results = await Promise.all([
      listCardTemplatesAction({ projectId: "sp-1" }),
      saveCardTemplateAction(input),
      deleteCardTemplateAction("tpl-1"),
    ]);

    for (const res of results) {
      expect(res).toEqual({ error: "Unauthorized" });
    }
    expect(h.listCardTemplates).not.toHaveBeenCalled();
    expect(h.saveCardTemplate).not.toHaveBeenCalled();
    expect(h.deleteCardTemplate).not.toHaveBeenCalled();
  });

  it("each action hands the web actor and the input to the service", async () => {
    const webActor = {
      userId: "user-1",
      name: "Mallory",
      email: "m@example.com",
      source: "web",
      scope: "write",
      workspaceId: null,
    };

    await listCardTemplatesAction({ workspaceId: "ws-1" });
    expect(h.listCardTemplates).toHaveBeenCalledWith(webActor, {
      workspaceId: "ws-1",
    });

    await saveCardTemplateAction(input);
    expect(h.saveCardTemplate).toHaveBeenCalledWith(webActor, input);

    await deleteCardTemplateAction("tpl-1");
    expect(h.deleteCardTemplate).toHaveBeenCalledWith(webActor, "tpl-1");
  });
});
