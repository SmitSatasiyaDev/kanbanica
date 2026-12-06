import { describe, expect, it } from "vitest";

async function loadRedirects() {
  const mod = await import("./next.config.mjs");
  return ((await mod.default.redirects?.()) ?? []) as Array<{
    source: string;
    destination: string;
    permanent: boolean;
    missing?: unknown[];
  }>;
}

describe("next.config redirects", () => {
  it("maps every legacy admin URL in order", async () => {
    expect(await loadRedirects()).toEqual([
      {
        source: "/admin/login",
        missing: [{ type: "query", key: "next" }],
        destination: "/login?next=%2Forbit",
        permanent: false,
      },
      { source: "/admin/login", destination: "/login", permanent: false },
      { source: "/admin", destination: "/orbit", permanent: false },
      { source: "/admin/users", destination: "/orbit/users", permanent: false },
      {
        source: "/admin/users/:id",
        destination: "/orbit/users/:id",
        permanent: false,
      },
      {
        source: "/admin/workspaces",
        destination: "/orbit/workspaces",
        permanent: false,
      },
      {
        source: "/admin/workspaces/:id",
        destination: "/orbit/workspaces/:id",
        permanent: false,
      },
      {
        source: "/admin/analytics",
        destination: "/orbit/analytics",
        permanent: false,
      },
      {
        source: "/admin/audit-log",
        destination: "/orbit/audit-log",
        permanent: false,
      },
      {
        source: "/admin/tickets",
        destination: "/orbit/tickets",
        permanent: false,
      },
      {
        source: "/admin/tickets/:id",
        destination: "/orbit/tickets/:id",
        permanent: false,
      },
      {
        source: "/admin/help-center",
        destination: "/orbit/help-center",
        permanent: false,
      },
      { source: "/admin/:path*", destination: "/orbit", permanent: false },
    ]);
  });

  it("never redirects /api/admin", async () => {
    for (const r of await loadRedirects()) {
      expect(r.source.startsWith("/api")).toBe(false);
    }
  });
});
