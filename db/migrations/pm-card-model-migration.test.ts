import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { listStatus, task, taskExternalLink, taskLink } from "@/db/schema";

const dir = __dirname;
const journal = JSON.parse(
  readFileSync(join(dir, "meta/_journal.json"), "utf8")
) as { entries: { idx: number; tag: string }[] };

describe("pm card model migration", () => {
  const entry = journal.entries.find((e) => e.tag.endsWith("_pm_card_model"));
  const sql = () => readFileSync(join(dir, `${entry!.tag}.sql`), "utf8");
  const statements = () =>
    sql()
      .split("--> statement-breakpoint")
      .map((x) => x.trim())
      .filter(Boolean);

  // The number is whatever follows the newest migration the base had; only the
  // suffix is fixed.
  it("is registered in the journal by its _pm_card_model suffix and its SQL file exists", () => {
    expect(entry).toBeDefined();
    expect(entry!.tag).toMatch(/^\d{4}_pm_card_model$/);
    expect(entry!.tag.slice(0, 4)).toBe(String(entry!.idx).padStart(4, "0"));
    expect(() => sql()).not.toThrow();
  });

  it("adds task.type with default task and its check", () => {
    const s = sql();
    expect(s).toContain(
      `ALTER TABLE "task" ADD COLUMN "type" text DEFAULT 'task' NOT NULL;`
    );
    expect(s).toMatch(
      /ALTER TABLE "task" ADD CONSTRAINT "task_type_check" CHECK \("task"\."type" in \('task','feature','bug','chore','spike','epic'\)\);/
    );
    const col = getTableColumns(task).type;
    expect(col.notNull).toBe(true);
    expect(col.default).toBe("task");
  });

  it("adds task.external_ref and the partial unique index on list and ref", () => {
    const s = sql();
    expect(s).toContain(`ALTER TABLE "task" ADD COLUMN "external_ref" text;`);
    expect(s).toMatch(
      /CREATE UNIQUE INDEX "task_list_external_ref_unique" ON "task" USING btree \("list_id","external_ref"\) WHERE "task"\."external_ref" is not null and "task"\."deleted_at" is null;/
    );
    expect(getTableColumns(task).externalRef.notNull).toBe(false);
  });

  it("does not add the workspace type or workspace updated indexes", () => {
    expect(sql()).not.toContain("task_workspace_type_idx");
    expect(sql()).not.toContain("task_workspace_updated_idx");
  });

  it("adds list_status.role with both checks", () => {
    const s = sql();
    expect(s).toContain(`ALTER TABLE "list_status" ADD COLUMN "role" text;`);
    expect(s).toMatch(
      /ALTER TABLE "list_status" ADD CONSTRAINT "list_status_role_check" CHECK \("list_status"\."role" is null or "list_status"\."role" in \('backlog','todo','on_hold','in_progress','in_review','waiting_on_owner','blocked','done','cancelled'\)\);/
    );
    const typeCheck = s.match(
      /ALTER TABLE "list_status" ADD CONSTRAINT "list_status_role_type_check" CHECK \(([^;]*)\);/
    );
    expect(typeCheck).not.toBeNull();
    const body = typeCheck![1];
    expect(body).toContain(`"list_status"."role" is null`);
    expect(body).toMatch(
      /"list_status"\."role" in \('backlog','todo','on_hold'\) and "list_status"\."type" = 'OPEN'/
    );
    expect(body).toMatch(
      /"list_status"\."role" in \('in_progress','in_review','waiting_on_owner','blocked'\) and "list_status"\."type" = 'ACTIVE'/
    );
    expect(body).toMatch(
      /"list_status"\."role" in \('done','cancelled'\) and "list_status"\."type" = 'CLOSED'/
    );
    expect(getTableColumns(listStatus).role.notNull).toBe(false);
  });

  it("creates task_link with cascading FKs, its constraints and no FK on created_by_agent_id", () => {
    const s = sql();
    expect(s).toContain('CREATE TABLE "task_link"');
    for (const [col, ref] of [
      ["workspace_id", "workspace"],
      ["task_id", "task"],
      ["target_task_id", "task"],
    ]) {
      expect(s).toMatch(
        new RegExp(
          `"task_link_${col}_${ref}_id_fk" FOREIGN KEY \\("${col}"\\) REFERENCES "public"\\."${ref}"\\("id"\\) ON DELETE cascade`
        )
      );
    }
    expect(s).not.toMatch(/task_link_created_by_agent_id_\w+_fk/);
    expect(s).toMatch(
      /CONSTRAINT "task_link_unique" UNIQUE\("task_id","target_task_id","kind"\)/
    );
    expect(s).toMatch(
      /CREATE UNIQUE INDEX "task_link_one_duplicate_of" ON "task_link" USING btree \("task_id"\) WHERE "task_link"\."kind" = 'duplicate_of';/
    );
    expect(s).toMatch(
      /CREATE INDEX "task_link_target_idx" ON "task_link" USING btree \("target_task_id"\);/
    );
    expect(s).toMatch(
      /CONSTRAINT "task_link_kind_check" CHECK \("task_link"\."kind" in \('relates_to','duplicate_of'\)\)/
    );
    expect(s).toMatch(
      /CONSTRAINT "task_link_not_self" CHECK \("task_link"\."task_id" <> "task_link"\."target_task_id"\)/
    );
    const cols = getTableColumns(taskLink);
    expect(cols.createdBy.notNull).toBe(true);
    expect(cols.createdByAgentId.notNull).toBe(false);
  });

  it("stores a related pair once, smaller id first, compared in the C collation", () => {
    expect(sql()).toMatch(
      /CONSTRAINT "task_link_relates_to_ordered" CHECK \("task_link"\."kind" <> 'relates_to' or "task_link"\."task_id" COLLATE "C" < "task_link"\."target_task_id" COLLATE "C"\)/
    );
  });

  it("creates task_external_link with cascading FKs, its constraints and an external_id index", () => {
    const s = sql();
    expect(s).toContain('CREATE TABLE "task_external_link"');
    expect(s).toMatch(
      /"task_external_link_workspace_id_workspace_id_fk" FOREIGN KEY \("workspace_id"\) REFERENCES "public"\."workspace"\("id"\) ON DELETE cascade/
    );
    expect(s).toMatch(
      /"task_external_link_task_id_task_id_fk" FOREIGN KEY \("task_id"\) REFERENCES "public"\."task"\("id"\) ON DELETE cascade/
    );
    expect(s).not.toMatch(/task_external_link_created_by_agent_id_\w+_fk/);
    expect(s).toMatch(
      /CONSTRAINT "task_external_link_task_url_unique" UNIQUE\("task_id","url"\)/
    );
    expect(s).toMatch(
      /CONSTRAINT "task_external_link_kind_check" CHECK \("task_external_link"\."kind" in \('pull_request','branch','commit','url'\)\)/
    );
    expect(s).toMatch(
      /CONSTRAINT "task_external_link_state_check" CHECK \("task_external_link"\."state" is null or \("task_external_link"\."kind" = 'pull_request' and "task_external_link"\."state" in \('open','draft','merged','closed'\)\)\)/
    );
    // Not unique: a webhook upserts by this key in 0.14.0, and two providers
    // may reuse an id.
    expect(s).toMatch(
      /CREATE INDEX "task_external_link_external_id_idx" ON "task_external_link" USING btree \("workspace_id","provider","external_id"\);/
    );
    expect(s).not.toMatch(/CREATE UNIQUE INDEX "task_external_link_external/);
    // On one task the same provider key is one link.
    expect(s).toMatch(
      /CREATE UNIQUE INDEX "task_external_link_task_external_id_unique" ON "task_external_link" USING btree \("task_id","external_id"\) WHERE "task_external_link"\."external_id" is not null;/
    );
    const cols = getTableColumns(taskExternalLink);
    expect(cols.externalId.notNull).toBe(false);
    expect(cols.provider.notNull).toBe(false);
    expect(cols.createdByAgentId.notNull).toBe(false);
  });

  it("gives both new tables created_at and updated_at with a default", () => {
    for (const table of [taskLink, taskExternalLink]) {
      const cols = getTableColumns(table);
      expect(cols.createdAt.notNull).toBe(true);
      expect(cols.createdAt.hasDefault).toBe(true);
      expect(cols.updatedAt.notNull).toBe(true);
      expect(cols.updatedAt.hasDefault).toBe(true);
    }
  });

  it("backfills exactly ten role updates, each by exact name and type, and nothing else", () => {
    const updates = statements().filter((x) => /^UPDATE\b/.test(x));
    expect(updates).toEqual([
      `UPDATE "list_status" SET "role" = 'backlog' WHERE "role" IS NULL AND "name" = 'Plans' AND "type" = 'OPEN';`,
      `UPDATE "list_status" SET "role" = 'todo' WHERE "role" IS NULL AND "name" = 'Todo' AND "type" = 'OPEN';`,
      `UPDATE "list_status" SET "role" = 'on_hold' WHERE "role" IS NULL AND "name" = 'On Hold' AND "type" = 'OPEN';`,
      `UPDATE "list_status" SET "role" = 'in_progress' WHERE "role" IS NULL AND "name" = 'In Progress' AND "type" = 'ACTIVE';`,
      `UPDATE "list_status" SET "role" = 'in_review' WHERE "role" IS NULL AND "name" = 'In Review' AND "type" = 'ACTIVE';`,
      `UPDATE "list_status" SET "role" = 'in_review' WHERE "role" IS NULL AND "name" = 'Review' AND "type" = 'ACTIVE';`,
      `UPDATE "list_status" SET "role" = 'waiting_on_owner' WHERE "role" IS NULL AND "name" = 'Waiting on You' AND "type" = 'ACTIVE';`,
      `UPDATE "list_status" SET "role" = 'blocked' WHERE "role" IS NULL AND "name" = 'Blocked' AND "type" = 'ACTIVE';`,
      `UPDATE "list_status" SET "role" = 'done' WHERE "role" IS NULL AND "name" = 'Done' AND "type" = 'CLOSED';`,
      `UPDATE "list_status" SET "role" = 'cancelled' WHERE "role" IS NULL AND "name" = 'Cancelled' AND "type" = 'CLOSED';`,
    ]);
    expect(sql()).not.toMatch(/^\s*DELETE\b/m);
  });

  it("runs the backfill last, after every constraint it has to satisfy", () => {
    const all = statements();
    const firstUpdate = all.findIndex((x) => x.startsWith("UPDATE"));
    expect(firstUpdate).toBeGreaterThan(-1);
    expect(all.slice(firstUpdate).every((x) => x.startsWith("UPDATE"))).toBe(
      true
    );
  });

  it("is otherwise additive", () => {
    const s = sql();
    expect(s).not.toMatch(/\bDROP\b/);
    expect(s).not.toMatch(/\bRENAME\b/);
    expect(s).not.toMatch(/\bTRUNCATE\b/);
  });

  it("fails fast on a lock wait and builds the task index before any other change to task", () => {
    const all = statements();
    expect(all[0]).toBe("SET LOCAL lock_timeout = '5s';");

    const index = all.findIndex((x) =>
      x.startsWith('CREATE UNIQUE INDEX "task_list_external_ref_unique"')
    );
    expect(index).toBeGreaterThan(0);

    // The index needs the new column, so only the two ADD COLUMN statements
    // come first. Every other statement that locks task for a check or a
    // foreign key comes after the index build.
    const beforeIndex = all.slice(1, index);
    expect(beforeIndex.length).toBeGreaterThan(0);
    expect(
      beforeIndex.every((x) =>
        /^ALTER TABLE "task" ADD COLUMN "(type|external_ref)" /.test(x)
      )
    ).toBe(true);

    const laterTaskAlter = all.findIndex(
      (x) => x.startsWith('ALTER TABLE "task" ADD CONSTRAINT')
    );
    expect(laterTaskAlter).toBeGreaterThan(index);

    // No index on an existing task table comes after a task ALTER ... CHECK.
    const taskIndexes = all
      .map((x, i) => (/^CREATE (UNIQUE )?INDEX .* ON "task" /.test(x) ? i : -1))
      .filter((i) => i >= 0);
    expect(taskIndexes.every((i) => i < laterTaskAlter)).toBe(true);
  });
});
