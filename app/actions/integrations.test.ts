import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  audit: vi.fn(),
  revalidatePath: vi.fn(),
  values: vi.fn(),
  onConflictDoUpdate: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: h.revalidatePath }));
vi.mock("web-push", () => ({ generateVAPIDKeys: vi.fn() }));
vi.mock("@/lib/authz", () => ({ requireAdmin: h.requireAdmin }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/crypto", () => ({ encryptSecret: (v: string) => `enc:${v}` }));
vi.mock("@/lib/smtp/client", () => ({ testSmtpConnection: vi.fn() }));
vi.mock("@/lib/storage", () => ({ testStorageConnection: vi.fn() }));
vi.mock("@/lib/integration-settings", () => ({
  getSmtpSettings: vi.fn(),
  getStorageSettings: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  db: {
    insert: () => ({ values: h.values }),
    transaction: vi.fn(),
  },
}));

import { saveIntegrationSettingsAction } from "@/app/actions/integrations";

beforeEach(() => {
  h.requireAdmin.mockReset();
  h.audit.mockReset();
  h.revalidatePath.mockReset();
  h.values.mockReset();
  h.onConflictDoUpdate.mockReset();
  h.requireAdmin.mockResolvedValue({
    user: { id: "admin-1", email: "admin@example.com" },
  });
  h.values.mockReturnValue({ onConflictDoUpdate: h.onConflictDoUpdate });
  h.onConflictDoUpdate.mockResolvedValue(undefined);
});

describe("saveIntegrationSettingsAction github section", () => {
  it("github.enabled must be boolean", async () => {
    for (const bad of ["true", 1, null, undefined, {}]) {
      const result = await saveIntegrationSettingsAction({
        github: { enabled: bad },
      });
      expect(result).toEqual({ error: "Invalid GitHub webhooks setting." });
    }
    expect(h.values).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("saves the switch in its own column and audits it as on or off", async () => {
    expect(
      await saveIntegrationSettingsAction({ github: { enabled: true } })
    ).toEqual({ ok: true });
    expect(h.values).toHaveBeenCalledWith(
      expect.objectContaining({ id: "default", githubWebhooksEnabled: true })
    );
    expect(h.audit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "integration_settings.updated",
        description: "Updated integration settings: github (webhooks on)",
        metadata: { sections: ["github (webhooks on)"] },
      })
    );

    await saveIntegrationSettingsAction({ github: { enabled: false } });
    expect(h.values).toHaveBeenLastCalledWith(
      expect.objectContaining({ githubWebhooksEnabled: false })
    );
    expect(h.audit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        description: "Updated integration settings: github (webhooks off)",
      })
    );
    expect(h.revalidatePath).toHaveBeenCalledWith("/orbit/integrations");
  });

  it("is admin only", async () => {
    h.requireAdmin.mockRejectedValue(new Error("Forbidden"));
    await expect(
      saveIntegrationSettingsAction({ github: { enabled: true } })
    ).rejects.toThrow("Forbidden");
    expect(h.values).not.toHaveBeenCalled();
  });
});
