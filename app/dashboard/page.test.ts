import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  fromTables: [] as unknown[],
}));

vi.mock("@/lib/authz", () => ({
  requireSession: vi.fn(async () => ({
    user: { id: "u1", email: "u1@example.com" },
  })),
}));
vi.mock("@/components/scaffold/app-shell", () => ({
  AppShell: () => null,
}));
vi.mock("@/components/scaffold/page-header", () => ({
  PageHeader: () => null,
}));
vi.mock("@/lib/db", () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.from = (table: unknown) => {
    h.fromTables.push(table);
    return chain;
  };
  for (const m of ["where", "orderBy"]) {
    chain[m] = () => chain;
  }
  const rows = [{ id: "u1", email: "u1@example.com", role: "user" }];
  chain.limit = () => Promise.resolve(rows);
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's thenable query builder
  chain.then = (res: (v: unknown) => unknown) => Promise.resolve([]).then(res);
  return { db: chain };
});

import DashboardPage from "@/app/dashboard/page";
import { emailOutbox } from "@/db/schema";

beforeEach(() => {
  h.fromTables.length = 0;
});

describe("/dashboard", () => {
  it("no longer reads the instance-wide email outbox", async () => {
    await DashboardPage();
    expect(h.fromTables.length).toBeGreaterThan(0);
    expect(h.fromTables).not.toContain(emailOutbox);
  });

  it("does not mention the outbox in its source", () => {
    const src = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "page.tsx"),
      "utf8"
    );
    expect(src).not.toContain("emailOutbox");
    expect(src).not.toContain("Email Outbox");
  });
});
