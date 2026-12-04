import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = __dirname;
const journal = JSON.parse(
  readFileSync(join(dir, "meta/_journal.json"), "utf8")
) as { entries: { idx: number; tag: string }[] };

describe("membership orphans migration", () => {
  const entry = journal.entries.find((e) =>
    e.tag.endsWith("_membership_orphans")
  );
  const indexes = journal.entries.find((e) =>
    e.tag.endsWith("_auth_lookup_indexes")
  );
  const sql = entry
    ? readFileSync(join(dir, `${entry.tag}.sql`), "utf8")
    : "";
  const statements = sql.split("--> statement-breakpoint");

  it("is registered after the index migration", () => {
    expect(entry).toBeDefined();
    expect(indexes).toBeDefined();
    expect(entry?.idx).toBeGreaterThan(indexes?.idx ?? Number.POSITIVE_INFINITY);
    expect(existsSync(join(dir, `${entry?.tag}.sql`))).toBe(true);
  });

  it("backs up before it deletes", () => {
    for (const [backup, del] of [
      ["space_member_orphans_backup_0043", 'DELETE FROM "space_member"'],
      ["channel_member_orphans_backup_0043", 'DELETE FROM "channel_member"'],
    ]) {
      const b = sql.indexOf(`CREATE TABLE IF NOT EXISTS "${backup}"`);
      const d = sql.indexOf(del);
      expect(b).toBeGreaterThan(-1);
      expect(d).toBeGreaterThan(-1);
      expect(b).toBeLessThan(d);
    }
  });

  it("deletes only rows without an ACTIVE membership in the owning workspace", () => {
    const deletes = statements.filter((s) => s.includes("DELETE FROM"));
    expect(deletes).toHaveLength(2);
    for (const stmt of deletes) {
      expect(stmt).toContain("NOT EXISTS");
      expect(stmt).toContain(`wm."status" = 'ACTIVE'`);
    }
    expect(sql).not.toMatch(/TRUNCATE|DROP/);
  });

  // The shared DB mocks cannot run this SQL, so pin the join and the scoping
  // text. Without the join, USING becomes a cross join and rows are deleted
  // when the user is not ACTIVE in any workspace that owns some project.
  const cases = [
    {
      name: "space_member",
      backup: "space_member_orphans_backup_0043",
      member: "sm",
      owner: "s",
      ownerTable: "space",
      ownerKey: "space_id",
    },
    {
      name: "channel_member",
      backup: "channel_member_orphans_backup_0043",
      member: "cm",
      owner: "c",
      ownerTable: "channel",
      ownerKey: "channel_id",
    },
  ];

  for (const c of cases) {
    describe(`${c.name} statements`, () => {
      const backup = statements.find((s) =>
        s.includes(`CREATE TABLE IF NOT EXISTS "${c.backup}"`)
      );
      const del = statements.find((s) =>
        s.includes(`DELETE FROM "${c.name}"`)
      );
      const notExists = (stmt: string) =>
        stmt.slice(stmt.indexOf("NOT EXISTS (SELECT")).replace(/;\s*$/, "").trim();

      it("joins each member row to its owning project or channel", () => {
        const join = `${c.owner}."id" = ${c.member}."${c.ownerKey}"`;
        expect(del).toContain(`USING "${c.ownerTable}" ${c.owner} WHERE ${join}`);
        // The join must be ANDed with the orphan check: with OR, every row
        // of every project or channel would be deleted.
        expect(del).toContain(`${join} AND NOT EXISTS`);
        expect(backup).toContain(
          `INNER JOIN "${c.ownerTable}" ${c.owner} ON ${join}`
        );
      });

      it("checks membership in the workspace that owns the row", () => {
        const scope = `wm."workspace_id" = ${c.owner}."workspace_id"`;
        expect(del).toContain(scope);
        expect(backup).toContain(scope);
      });

      it("checks membership of the same user", () => {
        const who = `wm."user_id" = ${c.member}."user_id"`;
        expect(del).toContain(who);
        expect(backup).toContain(who);
      });

      it("backs up exactly the rows it deletes", () => {
        expect(del).toBeDefined();
        expect(backup).toBeDefined();
        expect(notExists(del ?? "")).toMatch(/^NOT EXISTS \(SELECT/);
        expect(notExists(del ?? "")).toBe(notExists(backup ?? ""));
      });
    });
  }
});
