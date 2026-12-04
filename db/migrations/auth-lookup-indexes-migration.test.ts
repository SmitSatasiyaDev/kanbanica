import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { account, session, verification } from "@/db/schema/auth";

const dir = __dirname;
const journal = JSON.parse(
  readFileSync(join(dir, "meta/_journal.json"), "utf8")
) as { entries: { idx: number; tag: string }[] };

describe("auth lookup indexes migration", () => {
  const entry = journal.entries.find((e) =>
    e.tag.endsWith("_auth_lookup_indexes")
  );
  const previous = journal.entries.find((e) =>
    e.tag.endsWith("_credential_account_id")
  );

  it("is registered after 0041", () => {
    expect(entry).toBeDefined();
    expect(previous).toBeDefined();
    expect(entry?.idx).toBeGreaterThan(previous?.idx ?? Number.POSITIVE_INFINITY);
    expect(existsSync(join(dir, `${entry?.tag}.sql`))).toBe(true);
  });

  it("creates exactly the three lookup indexes, idempotently, without CONCURRENTLY", () => {
    const sql = readFileSync(join(dir, `${entry?.tag}.sql`), "utf8");
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "session_user_id_idx" ON "session" USING btree ("user_id")'
    );
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "account_user_id_idx" ON "account" USING btree ("user_id")'
    );
    expect(sql).toContain(
      'CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "verification" USING btree ("identifier")'
    );
    expect(sql.match(/CREATE INDEX/g)).toHaveLength(3);
    expect(sql).not.toMatch(/CONCURRENTLY|DROP|ALTER/i);
  });

  it("schema declares the indexes", () => {
    const names = (table: Parameters<typeof getTableConfig>[0]) =>
      getTableConfig(table).indexes.map((i) => i.config.name);
    expect(names(session)).toContain("session_user_id_idx");
    expect(names(account)).toContain("account_user_id_idx");
    expect(names(verification)).toContain("verification_identifier_idx");
  });
});
