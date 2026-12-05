import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  gitRepositoryLink,
  gitWebhookDelivery,
  integrationSettings,
  task,
  taskTemplate,
  workspace,
} from "@/db/schema";

const dir = __dirname;
const journal = JSON.parse(
  readFileSync(join(dir, "meta/_journal.json"), "utf8")
) as { entries: { idx: number; tag: string }[] };

describe("pm integrations migration", () => {
  const entry = journal.entries.find((e) => e.tag.endsWith("_pm_integrations"));
  const sql = () => readFileSync(join(dir, `${entry!.tag}.sql`), "utf8");
  const statements = () =>
    sql()
      .split("--> statement-breakpoint")
      .map((x) => x.trim())
      .filter(Boolean);

  // The number is whatever follows the newest migration the base had; only the
  // suffix is fixed.
  it("is registered in the journal by its _pm_integrations suffix and its SQL file exists", () => {
    expect(entry).toBeDefined();
    expect(entry!.tag).toMatch(/^\d{4}_pm_integrations$/);
    expect(entry!.tag.slice(0, 4)).toBe(String(entry!.idx).padStart(4, "0"));
    expect(() => sql()).not.toThrow();
  });

  it("starts with SET LOCAL lock_timeout", () => {
    expect(statements()[0]).toBe("SET LOCAL lock_timeout = '5s';");
  });

  it("adds task.epic_id with an ON DELETE SET NULL self reference, its partial index and the not-self check", () => {
    const s = sql();
    expect(s).toContain(`ALTER TABLE "task" ADD COLUMN "epic_id" text;`);
    expect(s).toMatch(
      /ALTER TABLE "task" ADD CONSTRAINT "task_epic_id_task_id_fk" FOREIGN KEY \("epic_id"\) REFERENCES "public"\."task"\("id"\) ON DELETE set null/
    );
    expect(s).toMatch(
      /CREATE INDEX "task_epic_id_idx" ON "task" USING btree \("epic_id"\) WHERE "task"\."epic_id" is not null;/
    );
    expect(s).toMatch(
      /ALTER TABLE "task" ADD CONSTRAINT "task_epic_not_self" CHECK \("task"\."epic_id" is null or "task"\."epic_id" <> "task"\."id"\);/
    );
    const col = getTableColumns(task).epicId;
    expect(col.notNull).toBe(false);
    expect(col.hasDefault).toBe(false);
  });

  it("changes task in the order column, index, foreign key, check", () => {
    const all = statements();
    const at = (re: RegExp) => all.findIndex((x) => re.test(x));
    const column = at(/^ALTER TABLE "task" ADD COLUMN "epic_id"/);
    const index = at(/^CREATE INDEX "task_epic_id_idx"/);
    const fk = at(/^ALTER TABLE "task" ADD CONSTRAINT "task_epic_id_task_id_fk"/);
    const check = at(/^ALTER TABLE "task" ADD CONSTRAINT "task_epic_not_self"/);
    expect(column).toBe(1);
    expect(index).toBe(2);
    expect(fk).toBeGreaterThan(index);
    expect(check).toBeGreaterThan(fk);
  });

  it("adds workspace.card_key_prefix with its pattern check", () => {
    const s = sql();
    expect(s).toContain(`ALTER TABLE "workspace" ADD COLUMN "card_key_prefix" text;`);
    expect(s).toMatch(
      /ALTER TABLE "workspace" ADD CONSTRAINT "workspace_card_key_prefix_check" CHECK \("workspace"\."card_key_prefix" is null or "workspace"\."card_key_prefix" ~ '\^\[A-Z\]\{2,10\}\$'\);/
    );
    expect(getTableColumns(workspace).cardKeyPrefix.notNull).toBe(false);
  });

  it("adds integration_settings.github_webhooks_enabled as a nullable boolean with no default", () => {
    expect(sql()).toContain(
      `ALTER TABLE "integration_settings" ADD COLUMN "github_webhooks_enabled" boolean;`
    );
    const col = getTableColumns(integrationSettings).githubWebhooksEnabled;
    expect(col.notNull).toBe(false);
    expect(col.hasDefault).toBe(false);
  });

  it("creates git_repository_link with a cascading workspace FK, the provider and lowercase checks and the unique (workspace_id, provider, repo_full_name)", () => {
    const s = sql();
    expect(s).toContain('CREATE TABLE "git_repository_link"');
    expect(s).toMatch(
      /"git_repository_link_workspace_id_workspace_id_fk" FOREIGN KEY \("workspace_id"\) REFERENCES "public"\."workspace"\("id"\) ON DELETE cascade/
    );
    expect(s).toMatch(
      /CONSTRAINT "git_repository_link_workspace_repo_unique" UNIQUE\("workspace_id","provider","repo_full_name"\)/
    );
    expect(s).toMatch(
      /CONSTRAINT "git_repository_link_provider_check" CHECK \("git_repository_link"\."provider" in \('github'\)\)/
    );
    expect(s).toMatch(
      /CONSTRAINT "git_repository_link_repo_lower_check" CHECK \("git_repository_link"\."repo_full_name" = lower\("git_repository_link"\."repo_full_name"\)\)/
    );
    expect(s).toContain(`"provider" text DEFAULT 'github' NOT NULL`);
    expect(s).toContain(`"auto_status" boolean DEFAULT true NOT NULL`);
    expect(s).not.toMatch(/git_repository_link_created_by_\w+_fk/);
    const cols = getTableColumns(gitRepositoryLink);
    expect(cols.webhookSecretEncrypted.notNull).toBe(true);
    expect(cols.previousSecretEncrypted.notNull).toBe(false);
    expect(cols.previousSecretExpiresAt.notNull).toBe(false);
    expect(cols.lastDeliveryAt.notNull).toBe(false);
    expect(cols.createdBy.notNull).toBe(true);
    expect(cols.createdAt.hasDefault).toBe(true);
    expect(cols.updatedAt.hasDefault).toBe(true);
  });

  it("creates git_webhook_delivery with the primary key (repo_link_id, delivery_id) and a received_at index", () => {
    const s = sql();
    expect(s).toContain('CREATE TABLE "git_webhook_delivery"');
    expect(s).toMatch(
      /CONSTRAINT "git_webhook_delivery_pk" PRIMARY KEY\("repo_link_id","delivery_id"\)/
    );
    expect(s).toMatch(
      /"git_webhook_delivery_repo_link_id_git_repository_link_id_fk" FOREIGN KEY \("repo_link_id"\) REFERENCES "public"\."git_repository_link"\("id"\) ON DELETE cascade/
    );
    expect(s).toMatch(
      /CREATE INDEX "git_webhook_delivery_received_idx" ON "git_webhook_delivery" USING btree \("received_at"\);/
    );
  });

  it("keeps a body hash and a completion time on git_webhook_delivery, and no created_at or updated_at", () => {
    const s = sql();
    expect(s).toContain(`"body_sha256" text NOT NULL`);
    expect(s).toMatch(
      /CREATE UNIQUE INDEX "git_webhook_delivery_body_unique" ON "git_webhook_delivery" USING btree \("repo_link_id","body_sha256"\);/
    );
    const cols = getTableColumns(gitWebhookDelivery);
    expect(cols.bodySha256.notNull).toBe(true);
    expect(cols.completedAt.notNull).toBe(false);
    expect(cols.receivedAt.notNull).toBe(true);
    expect(cols.receivedAt.hasDefault).toBe(true);
    expect("createdAt" in cols).toBe(false);
    expect("updatedAt" in cols).toBe(false);
  });

  it("creates task_template with the type check and both partial unique indexes", () => {
    const s = sql();
    expect(s).toContain('CREATE TABLE "task_template"');
    expect(s).toMatch(
      /"task_template_workspace_id_workspace_id_fk" FOREIGN KEY \("workspace_id"\) REFERENCES "public"\."workspace"\("id"\) ON DELETE cascade/
    );
    expect(s).toMatch(
      /"task_template_space_id_space_id_fk" FOREIGN KEY \("space_id"\) REFERENCES "public"\."space"\("id"\) ON DELETE cascade/
    );
    expect(s).toMatch(
      /CONSTRAINT "task_template_type_check" CHECK \("task_template"\."type" in \('task','feature','bug','chore','spike','epic'\)\)/
    );
    expect(s).toMatch(
      /CREATE UNIQUE INDEX "task_template_workspace_type_unique" ON "task_template" USING btree \("workspace_id","type"\) WHERE "task_template"\."space_id" is null;/
    );
    expect(s).toMatch(
      /CREATE UNIQUE INDEX "task_template_space_type_unique" ON "task_template" USING btree \("space_id","type"\) WHERE "task_template"\."space_id" is not null;/
    );
    expect(s).toContain(`"required_sections" text[] DEFAULT '{}'::text[] NOT NULL`);
    expect(s).toContain(`"required_fields" text[] DEFAULT '{}'::text[] NOT NULL`);
    expect(s).toContain(`"enforce" boolean DEFAULT false NOT NULL`);
    const cols = getTableColumns(taskTemplate);
    expect(cols.spaceId.notNull).toBe(false);
    expect(cols.body.notNull).toBe(false);
    expect(cols.createdBy.notNull).toBe(true);
    expect(cols.createdAt.hasDefault).toBe(true);
    expect(cols.updatedAt.hasDefault).toBe(true);
  });

  it("is additive", () => {
    // No statement begins with a destructive verb. ON DELETE clauses inside
    // foreign keys are fine, so this is not a substring scan.
    const destructive = statements().filter((x) =>
      /^(DROP|UPDATE|DELETE|TRUNCATE)\b/i.test(x)
    );
    expect(destructive).toEqual([]);
    expect(sql()).not.toMatch(/\bRENAME\b/);
  });

  it("changes task and workspace before it creates the new tables", () => {
    const all = statements();
    const firstCreateTable = all.findIndex((x) => x.startsWith("CREATE TABLE"));
    expect(firstCreateTable).toBeGreaterThan(0);
    // Only the old tables' own changes sit before the first CREATE TABLE; the
    // new tables' foreign keys and indexes come after their CREATE TABLE.
    const oldBefore = all
      .slice(0, firstCreateTable)
      .every(
        (x) =>
          x.startsWith("SET LOCAL") ||
          /^ALTER TABLE "(task|workspace|integration_settings)" /.test(x) ||
          /^CREATE INDEX "task_epic_id_idx"/.test(x)
      );
    expect(oldBefore).toBe(true);
  });
});
