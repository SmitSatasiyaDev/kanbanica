import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  env: {} as Record<string, unknown>,
}));

vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  // The real cache() memoizes per request; the tests change the row between calls.
  cache: <T>(fn: T) => fn,
}));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => h.rows }) }),
    }),
  },
}));
vi.mock("@/lib/env", () => ({ env: h.env }));

import {
  getIntegrationSettingsSummary,
  isGithubWebhooksEnabled,
  resolvePasswordSignup,
} from "@/lib/integration-settings";

beforeEach(() => {
  h.rows = [];
  for (const key of Object.keys(h.env)) {
    delete h.env[key];
  }
});

describe("resolvePasswordSignup", () => {
  it("uses the .env flag until an admin has set the switch", () => {
    expect(resolvePasswordSignup(null, true)).toBe(true);
    expect(resolvePasswordSignup(undefined, false)).toBe(false);
  });

  it("lets the admin switch override .env in both directions", () => {
    expect(resolvePasswordSignup(true, false)).toBe(true);
    expect(resolvePasswordSignup(false, true)).toBe(false);
  });
});

describe("github webhooks switch", () => {
  it("github switch: DB true/false wins, null falls back to GITHUB_WEBHOOKS_ENABLED, then off", async () => {
    // DB true wins over a false .env.
    h.rows = [{ githubWebhooksEnabled: true }];
    h.env.GITHUB_WEBHOOKS_ENABLED = false;
    expect(await isGithubWebhooksEnabled()).toBe(true);

    // DB false wins over a true .env.
    h.rows = [{ githubWebhooksEnabled: false }];
    h.env.GITHUB_WEBHOOKS_ENABLED = true;
    expect(await isGithubWebhooksEnabled()).toBe(false);

    // null (never set) falls back to .env.
    h.rows = [{ githubWebhooksEnabled: null }];
    h.env.GITHUB_WEBHOOKS_ENABLED = true;
    expect(await isGithubWebhooksEnabled()).toBe(true);

    // The row was never written: .env decides.
    h.rows = [];
    h.env.GITHUB_WEBHOOKS_ENABLED = true;
    expect(await isGithubWebhooksEnabled()).toBe(true);

    // Nothing anywhere: off.
    h.rows = [];
    h.env.GITHUB_WEBHOOKS_ENABLED = false;
    expect(await isGithubWebhooksEnabled()).toBe(false);
    h.env.GITHUB_WEBHOOKS_ENABLED = undefined;
    expect(await isGithubWebhooksEnabled()).toBe(false);
  });

  it("the summary carries the effective value, not only the DB column", async () => {
    h.rows = [{ githubWebhooksEnabled: null }];
    h.env.GITHUB_WEBHOOKS_ENABLED = true;
    expect((await getIntegrationSettingsSummary()).github).toEqual({
      enabled: true,
    });

    h.rows = [{ githubWebhooksEnabled: false }];
    expect((await getIntegrationSettingsSummary()).github).toEqual({
      enabled: false,
    });
  });
});
