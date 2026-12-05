SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "epic_id" text;--> statement-breakpoint
CREATE INDEX "task_epic_id_idx" ON "task" USING btree ("epic_id") WHERE "task"."epic_id" is not null;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_epic_id_task_id_fk" FOREIGN KEY ("epic_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_epic_not_self" CHECK ("task"."epic_id" is null or "task"."epic_id" <> "task"."id");--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "card_key_prefix" text;--> statement-breakpoint
ALTER TABLE "workspace" ADD CONSTRAINT "workspace_card_key_prefix_check" CHECK ("workspace"."card_key_prefix" is null or "workspace"."card_key_prefix" ~ '^[A-Z]{2,10}$');--> statement-breakpoint
ALTER TABLE "integration_settings" ADD COLUMN "github_webhooks_enabled" boolean;--> statement-breakpoint
CREATE TABLE "task_template" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"space_id" text,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"body" json,
	"required_sections" text[] DEFAULT '{}'::text[] NOT NULL,
	"required_fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"enforce" boolean DEFAULT false NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_template_type_check" CHECK ("task_template"."type" in ('task','feature','bug','chore','spike','epic'))
);
--> statement-breakpoint
CREATE TABLE "git_repository_link" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"provider" text DEFAULT 'github' NOT NULL,
	"repo_full_name" text NOT NULL,
	"webhook_secret_encrypted" text NOT NULL,
	"previous_secret_encrypted" text,
	"previous_secret_expires_at" timestamp with time zone,
	"auto_status" boolean DEFAULT true NOT NULL,
	"created_by" text NOT NULL,
	"last_delivery_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "git_repository_link_workspace_repo_unique" UNIQUE("workspace_id","provider","repo_full_name"),
	CONSTRAINT "git_repository_link_provider_check" CHECK ("git_repository_link"."provider" in ('github')),
	CONSTRAINT "git_repository_link_repo_lower_check" CHECK ("git_repository_link"."repo_full_name" = lower("git_repository_link"."repo_full_name"))
);
--> statement-breakpoint
CREATE TABLE "git_webhook_delivery" (
	"repo_link_id" text NOT NULL,
	"delivery_id" text NOT NULL,
	"body_sha256" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "git_webhook_delivery_pk" PRIMARY KEY("repo_link_id","delivery_id")
);
--> statement-breakpoint
ALTER TABLE "task_template" ADD CONSTRAINT "task_template_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_template" ADD CONSTRAINT "task_template_space_id_space_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."space"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "git_repository_link" ADD CONSTRAINT "git_repository_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "git_webhook_delivery" ADD CONSTRAINT "git_webhook_delivery_repo_link_id_git_repository_link_id_fk" FOREIGN KEY ("repo_link_id") REFERENCES "public"."git_repository_link"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_template_workspace_type_unique" ON "task_template" USING btree ("workspace_id","type") WHERE "task_template"."space_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "task_template_space_type_unique" ON "task_template" USING btree ("space_id","type") WHERE "task_template"."space_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "git_webhook_delivery_body_unique" ON "git_webhook_delivery" USING btree ("repo_link_id","body_sha256");--> statement-breakpoint
CREATE INDEX "git_webhook_delivery_received_idx" ON "git_webhook_delivery" USING btree ("received_at");
