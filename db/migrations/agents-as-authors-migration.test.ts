import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { activityLog, apiToken, comment, notification, task } from "@/db/schema";

const dir = __dirname;
const journal = JSON.parse(
  readFileSync(join(dir, "meta/_journal.json"), "utf8")
) as { entries: { idx: number; tag: string }[] };

describe("agents as authors migration", () => {
  const entry = journal.entries.find((e) => e.tag.endsWith("_agents_as_authors"));
  const sql = () => readFileSync(join(dir, `${entry!.tag}.sql`), "utf8");

  it("is registered in the journal and its SQL file exists", () => {
    expect(entry).toBeDefined();
    expect(existsSync(join(dir, `${entry!.tag}.sql`))).toBe(true);
  });

  it("creates agent and agent_space_grant with cascading FKs", () => {
    const s = sql();
    expect(s).toContain('CREATE TABLE "agent"');
    expect(s).toContain('CREATE TABLE "agent_space_grant"');
    expect(s).toMatch(
      /"agent_workspace_id_workspace_id_fk" FOREIGN KEY \("workspace_id"\) REFERENCES "public"\."workspace"\("id"\) ON DELETE cascade/
    );
    expect(s).toMatch(
      /"agent_space_grant_agent_id_agent_id_fk" FOREIGN KEY \("agent_id"\) REFERENCES "public"\."agent"\("id"\) ON DELETE cascade/
    );
    expect(s).toMatch(
      /"agent_space_grant_space_id_space_id_fk" FOREIGN KEY \("space_id"\) REFERENCES "public"\."space"\("id"\) ON DELETE cascade/
    );
    expect(s).toMatch(
      /CREATE UNIQUE INDEX "agent_workspace_name_unique" ON "agent" USING btree \("workspace_id",lower\("name"\)\)/
    );
    expect(s).toContain('CREATE INDEX "agent_workspace_id_idx"');
    expect(s).toContain('CREATE INDEX "agent_owner_user_id_idx"');
    expect(s).toContain('"agent_space_grant_unique" UNIQUE("agent_id","space_id")');
  });

  it("adds api_token.agent_id with a cascading FK and an index", () => {
    const s = sql();
    expect(s).toContain('ALTER TABLE "api_token" ADD COLUMN "agent_id" text;');
    expect(s).toMatch(
      /ALTER TABLE "api_token" ADD CONSTRAINT "api_token_agent_id_agent_id_fk" FOREIGN KEY \("agent_id"\) REFERENCES "public"\."agent"\("id"\) ON DELETE cascade/
    );
    expect(s).toContain('CREATE INDEX "api_token_agent_id_idx"');
  });

  it("adds plain nullable agent columns with no FK", () => {
    const s = sql();
    expect(s).toContain('ALTER TABLE "comment" ADD COLUMN "agent_id" text;');
    expect(s).toContain('ALTER TABLE "activity_log" ADD COLUMN "agent_id" text;');
    expect(s).toContain('ALTER TABLE "notification" ADD COLUMN "actor_agent_id" text;');
    expect(s).toContain('ALTER TABLE "task" ADD COLUMN "reporter_agent_id" text;');
    expect(s).not.toMatch(/"(comment|activity_log)_agent_id_\w+_fk"/);
    expect(s).not.toMatch(/notification_actor_agent_id_\w+_fk/);
    expect(s).not.toMatch(/task_reporter_agent_id_\w+_fk/);
  });

  it("is additive", () => {
    expect(sql()).not.toMatch(/^\s*(UPDATE|DELETE|DROP)\b/m);
  });

  it("schema columns are nullable", () => {
    expect(getTableColumns(comment).agentId.notNull).toBe(false);
    expect(getTableColumns(activityLog).agentId.notNull).toBe(false);
    expect(getTableColumns(notification).actorAgentId.notNull).toBe(false);
    expect(getTableColumns(task).reporterAgentId.notNull).toBe(false);
    expect(getTableColumns(apiToken).agentId.notNull).toBe(false);
  });
});
