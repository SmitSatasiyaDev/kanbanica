SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "type" text DEFAULT 'task' NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "external_ref" text;--> statement-breakpoint
CREATE UNIQUE INDEX "task_list_external_ref_unique" ON "task" USING btree ("list_id","external_ref") WHERE "task"."external_ref" is not null and "task"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_type_check" CHECK ("task"."type" in ('task','feature','bug','chore','spike','epic'));--> statement-breakpoint
ALTER TABLE "list_status" ADD COLUMN "role" text;--> statement-breakpoint
ALTER TABLE "list_status" ADD CONSTRAINT "list_status_role_check" CHECK ("list_status"."role" is null or "list_status"."role" in ('backlog','todo','on_hold','in_progress','in_review','waiting_on_owner','blocked','done','cancelled'));--> statement-breakpoint
ALTER TABLE "list_status" ADD CONSTRAINT "list_status_role_type_check" CHECK ("list_status"."role" is null or ("list_status"."role" in ('backlog','todo','on_hold') and "list_status"."type" = 'OPEN') or ("list_status"."role" in ('in_progress','in_review','waiting_on_owner','blocked') and "list_status"."type" = 'ACTIVE') or ("list_status"."role" in ('done','cancelled') and "list_status"."type" = 'CLOSED'));--> statement-breakpoint
CREATE TABLE "task_external_link" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"task_id" text NOT NULL,
	"kind" text NOT NULL,
	"url" text NOT NULL,
	"title" text,
	"state" text,
	"provider" text,
	"external_id" text,
	"created_by" text NOT NULL,
	"created_by_agent_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_external_link_task_url_unique" UNIQUE("task_id","url"),
	CONSTRAINT "task_external_link_kind_check" CHECK ("task_external_link"."kind" in ('pull_request','branch','commit','url')),
	CONSTRAINT "task_external_link_state_check" CHECK ("task_external_link"."state" is null or ("task_external_link"."kind" = 'pull_request' and "task_external_link"."state" in ('open','draft','merged','closed')))
);
--> statement-breakpoint
CREATE TABLE "task_link" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"task_id" text NOT NULL,
	"target_task_id" text NOT NULL,
	"kind" text NOT NULL,
	"created_by" text NOT NULL,
	"created_by_agent_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_link_unique" UNIQUE("task_id","target_task_id","kind"),
	CONSTRAINT "task_link_kind_check" CHECK ("task_link"."kind" in ('relates_to','duplicate_of')),
	CONSTRAINT "task_link_not_self" CHECK ("task_link"."task_id" <> "task_link"."target_task_id"),
	CONSTRAINT "task_link_relates_to_ordered" CHECK ("task_link"."kind" <> 'relates_to' or "task_link"."task_id" COLLATE "C" < "task_link"."target_task_id" COLLATE "C")
);
--> statement-breakpoint
ALTER TABLE "task_external_link" ADD CONSTRAINT "task_external_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_external_link" ADD CONSTRAINT "task_external_link_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_link" ADD CONSTRAINT "task_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_link" ADD CONSTRAINT "task_link_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_link" ADD CONSTRAINT "task_link_target_task_id_task_id_fk" FOREIGN KEY ("target_task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_external_link_external_id_idx" ON "task_external_link" USING btree ("workspace_id","provider","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_external_link_task_external_id_unique" ON "task_external_link" USING btree ("task_id","external_id") WHERE "task_external_link"."external_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "task_link_one_duplicate_of" ON "task_link" USING btree ("task_id") WHERE "task_link"."kind" = 'duplicate_of';--> statement-breakpoint
CREATE INDEX "task_link_target_idx" ON "task_link" USING btree ("target_task_id");--> statement-breakpoint
UPDATE "list_status" SET "role" = 'backlog' WHERE "role" IS NULL AND "name" = 'Plans' AND "type" = 'OPEN';--> statement-breakpoint
UPDATE "list_status" SET "role" = 'todo' WHERE "role" IS NULL AND "name" = 'Todo' AND "type" = 'OPEN';--> statement-breakpoint
UPDATE "list_status" SET "role" = 'on_hold' WHERE "role" IS NULL AND "name" = 'On Hold' AND "type" = 'OPEN';--> statement-breakpoint
UPDATE "list_status" SET "role" = 'in_progress' WHERE "role" IS NULL AND "name" = 'In Progress' AND "type" = 'ACTIVE';--> statement-breakpoint
UPDATE "list_status" SET "role" = 'in_review' WHERE "role" IS NULL AND "name" = 'In Review' AND "type" = 'ACTIVE';--> statement-breakpoint
UPDATE "list_status" SET "role" = 'in_review' WHERE "role" IS NULL AND "name" = 'Review' AND "type" = 'ACTIVE';--> statement-breakpoint
UPDATE "list_status" SET "role" = 'waiting_on_owner' WHERE "role" IS NULL AND "name" = 'Waiting on You' AND "type" = 'ACTIVE';--> statement-breakpoint
UPDATE "list_status" SET "role" = 'blocked' WHERE "role" IS NULL AND "name" = 'Blocked' AND "type" = 'ACTIVE';--> statement-breakpoint
UPDATE "list_status" SET "role" = 'done' WHERE "role" IS NULL AND "name" = 'Done' AND "type" = 'CLOSED';--> statement-breakpoint
UPDATE "list_status" SET "role" = 'cancelled' WHERE "role" IS NULL AND "name" = 'Cancelled' AND "type" = 'CLOSED';
