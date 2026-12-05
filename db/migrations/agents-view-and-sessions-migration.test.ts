import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { agent, taskAgentAssignee } from "@/db/schema";

const dir = __dirname;
const journal = JSON.parse(
  readFileSync(join(dir, "meta/_journal.json"), "utf8")
) as { entries: { idx: number; tag: string }[] };

describe("agents view and sessions migration", () => {
  const entry = journal.entries.find((e) =>
    e.tag.endsWith("_agents_view_and_sessions")
  );
  const sql = () => readFileSync(join(dir, `${entry!.tag}.sql`), "utf8");

  it("is registered in the journal and its SQL file exists", () => {
    expect(entry).toBeDefined();
    expect(() => sql()).not.toThrow();
  });

  it("creates task_agent_assignee with cascading FKs", () => {
    const s = sql();
    expect(s).toContain('CREATE TABLE "task_agent_assignee"');
    expect(s).toMatch(
      /"task_agent_assignee_task_id_task_id_fk" FOREIGN KEY \("task_id"\) REFERENCES "public"\."task"\("id"\) ON DELETE cascade/
    );
    expect(s).toMatch(
      /"task_agent_assignee_agent_id_agent_id_fk" FOREIGN KEY \("agent_id"\) REFERENCES "public"\."agent"\("id"\) ON DELETE cascade/
    );
    expect(s).toMatch(
      /"task_agent_assignee_workspace_id_workspace_id_fk" FOREIGN KEY \("workspace_id"\) REFERENCES "public"\."workspace"\("id"\) ON DELETE cascade/
    );
    expect(s).toMatch(
      /CREATE UNIQUE INDEX "task_agent_assignee_task_agent_unique" ON "task_agent_assignee" USING btree \("task_id","agent_id"\)/
    );
    expect(s).toContain('CREATE INDEX "task_agent_assignee_agent_id_idx"');
    expect(s).toContain('CREATE INDEX "task_agent_assignee_workspace_id_idx"');
    expect(s).toMatch(
      /CREATE INDEX "task_agent_assignee_working_idx" ON "task_agent_assignee" USING btree \("workspace_id","last_seen_at"\) WHERE "task_agent_assignee"\."working_since" is not null/
    );
  });

  it("adds the session columns to agent with no new FK", () => {
    const s = sql();
    expect(s).toContain(
      'ALTER TABLE "agent" ADD COLUMN "kind" text DEFAULT \'agent\' NOT NULL;'
    );
    expect(s).toContain('ALTER TABLE "agent" ADD COLUMN "parent_agent_id" text;');
    expect(s).toContain('ALTER TABLE "agent" ADD COLUMN "token_id" text;');
    expect(s).toContain('ALTER TABLE "agent" ADD COLUMN "connection_id" text;');
    expect(s).toContain('ALTER TABLE "agent" ADD COLUMN "label" text;');
    expect(s).toMatch(
      /ALTER TABLE "agent" ADD COLUMN "last_seen_at" timestamp with time zone;/
    );
    expect(s).toMatch(
      /ALTER TABLE "agent" ADD COLUMN "ended_at" timestamp with time zone;/
    );
    expect(s).toMatch(
      /ALTER TABLE "agent" ADD COLUMN "first_write_at" timestamp with time zone;/
    );
    expect(s).not.toMatch(/agent_parent_agent_id_\w+_fk|agent_token_id_\w+_fk/);
  });

  it("makes agent.workspace_id nullable", () => {
    expect(sql()).toContain(
      'ALTER TABLE "agent" ALTER COLUMN "workspace_id" DROP NOT NULL;'
    );
    expect(getTableColumns(agent).workspaceId.notNull).toBe(false);
  });

  it("rebuilds only the agent name index, as partial on kind", () => {
    const s = sql();
    expect(s).toContain('DROP INDEX "agent_workspace_name_unique";');
    expect(s).toMatch(
      /CREATE UNIQUE INDEX "agent_workspace_name_unique" ON "agent" USING btree \("workspace_id",lower\("name"\)\) WHERE "agent"\."kind" = 'agent'/
    );
    // The drop comes first, so the create does not collide with the old index.
    expect(s.indexOf("DROP INDEX")).toBeLessThan(
      s.indexOf('CREATE UNIQUE INDEX "agent_workspace_name_unique"')
    );
  });

  it("indexes the assignee table by workspace, newest first", () => {
    expect(sql()).toContain(
      'CREATE INDEX "task_agent_assignee_workspace_created_idx" ON "task_agent_assignee" USING btree ("workspace_id","created_at" DESC NULLS LAST);'
    );
  });

  it("creates the three session indexes and the activity index", () => {
    const s = sql();
    expect(s).toMatch(
      /CREATE UNIQUE INDEX "agent_session_connection_idx" ON "agent" USING btree \("token_id","connection_id"\) WHERE "agent"\."kind" = 'session' and "agent"\."ended_at" is null/
    );
    expect(s).toMatch(
      /CREATE INDEX "agent_session_idle_idx" ON "agent" USING btree \("last_seen_at"\) WHERE "agent"\."kind" = 'session' and "agent"\."ended_at" is null/
    );
    expect(s).toMatch(
      /CREATE INDEX "agent_session_purge_idx" ON "agent" USING btree \("last_seen_at"\) WHERE "agent"\."kind" = 'session' and "agent"\."first_write_at" is null/
    );
    expect(s).toMatch(
      /CREATE INDEX "activity_log_agent_status_idx" ON "activity_log" USING btree \("created_at"\) WHERE "activity_log"\."agent_id" is not null and "activity_log"\."event_type" = 'status_changed'/
    );
  });

  it("is otherwise additive", () => {
    const s = sql();
    expect(s.match(/^\s*DROP INDEX\b/gm) ?? []).toHaveLength(1);
    expect(s.match(/DROP NOT NULL/g) ?? []).toHaveLength(1);
    expect(s).not.toMatch(/^\s*(UPDATE|DELETE)\b/m);
    expect(s).not.toMatch(/DROP TABLE|DROP COLUMN/);
  });

  it("fails fast on a lock wait and builds the activity_log index before locking agent", () => {
    const statements = sql()
      .split("--> statement-breakpoint")
      .map((x) => x.trim());
    expect(statements[0]).toBe("SET LOCAL lock_timeout = '5s';");
    const activityIdx = statements.findIndex((x) =>
      x.startsWith('CREATE INDEX "activity_log_agent_status_idx"')
    );
    const firstAgentLock = statements.findIndex((x) =>
      /^(DROP INDEX|ALTER TABLE "agent"|ALTER TABLE "task_agent_assignee"|CREATE TABLE)/.test(
        x
      )
    );
    // The long non-concurrent build runs before any lock on agent, task or
    // workspace is taken, so it never stalls requests that need those tables.
    expect(activityIdx).toBe(1);
    expect(activityIdx).toBeLessThan(firstAgentLock);
  });

  it("indexes the four history columns right after the activity index, before any agent lock", () => {
    const statements = sql()
      .split("--> statement-breakpoint")
      .map((x) => x.trim());
    // The purge checks these columns for a session id, so each needs an index
    // that holds only the rows that name an agent.
    const expected = [
      /^CREATE INDEX "comment_agent_id_idx" ON "comment" USING btree \("agent_id"\) WHERE "comment"\."agent_id" is not null;$/,
      /^CREATE INDEX "activity_log_agent_id_idx" ON "activity_log" USING btree \("agent_id"\) WHERE "activity_log"\."agent_id" is not null;$/,
      /^CREATE INDEX "notification_actor_agent_id_idx" ON "notification" USING btree \("actor_agent_id"\) WHERE "notification"\."actor_agent_id" is not null;$/,
      /^CREATE INDEX "task_reporter_agent_id_idx" ON "task" USING btree \("reporter_agent_id"\) WHERE "task"\."reporter_agent_id" is not null;$/,
    ];
    expect(statements[1]).toMatch(/^CREATE INDEX "activity_log_agent_status_idx"/);
    expected.forEach((re, i) => {
      expect(statements[2 + i]).toMatch(re);
    });
    expect(statements[6]).toMatch(/^CREATE TABLE "task_agent_assignee"/);
  });

  it("schema: new agent columns and the assignee table", () => {
    const cols = getTableColumns(agent);
    expect(cols.kind.notNull).toBe(true);
    expect(cols.kind.default).toBe("agent");
    expect(cols.parentAgentId.notNull).toBe(false);
    expect(cols.tokenId.notNull).toBe(false);
    expect(cols.connectionId.notNull).toBe(false);
    expect(cols.label.notNull).toBe(false);
    expect(cols.lastSeenAt.notNull).toBe(false);
    expect(cols.endedAt.notNull).toBe(false);
    expect(cols.firstWriteAt.notNull).toBe(false);
    const a = getTableColumns(taskAgentAssignee);
    expect(a.workingSince.notNull).toBe(false);
    expect(a.assignedByUserId.notNull).toBe(true);
  });
});
