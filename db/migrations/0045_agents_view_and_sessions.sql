SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE INDEX "activity_log_agent_status_idx" ON "activity_log" USING btree ("created_at") WHERE "activity_log"."agent_id" is not null and "activity_log"."event_type" = 'status_changed';--> statement-breakpoint
CREATE INDEX "comment_agent_id_idx" ON "comment" USING btree ("agent_id") WHERE "comment"."agent_id" is not null;--> statement-breakpoint
CREATE INDEX "activity_log_agent_id_idx" ON "activity_log" USING btree ("agent_id") WHERE "activity_log"."agent_id" is not null;--> statement-breakpoint
CREATE INDEX "notification_actor_agent_id_idx" ON "notification" USING btree ("actor_agent_id") WHERE "notification"."actor_agent_id" is not null;--> statement-breakpoint
CREATE INDEX "task_reporter_agent_id_idx" ON "task" USING btree ("reporter_agent_id") WHERE "task"."reporter_agent_id" is not null;--> statement-breakpoint
CREATE TABLE "task_agent_assignee" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"assigned_by_user_id" text NOT NULL,
	"working_since" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "agent_workspace_name_unique";--> statement-breakpoint
ALTER TABLE "agent" ALTER COLUMN "workspace_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "kind" text DEFAULT 'agent' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "parent_agent_id" text;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "token_id" text;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "connection_id" text;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "last_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "first_write_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_agent_assignee" ADD CONSTRAINT "task_agent_assignee_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_agent_assignee" ADD CONSTRAINT "task_agent_assignee_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_agent_assignee" ADD CONSTRAINT "task_agent_assignee_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_agent_assignee_task_agent_unique" ON "task_agent_assignee" USING btree ("task_id","agent_id");--> statement-breakpoint
CREATE INDEX "task_agent_assignee_agent_id_idx" ON "task_agent_assignee" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "task_agent_assignee_workspace_id_idx" ON "task_agent_assignee" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "task_agent_assignee_workspace_created_idx" ON "task_agent_assignee" USING btree ("workspace_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "task_agent_assignee_working_idx" ON "task_agent_assignee" USING btree ("workspace_id","last_seen_at") WHERE "task_agent_assignee"."working_since" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_session_connection_idx" ON "agent" USING btree ("token_id","connection_id") WHERE "agent"."kind" = 'session' and "agent"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "agent_session_idle_idx" ON "agent" USING btree ("last_seen_at") WHERE "agent"."kind" = 'session' and "agent"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "agent_session_purge_idx" ON "agent" USING btree ("last_seen_at") WHERE "agent"."kind" = 'session' and "agent"."first_write_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_workspace_name_unique" ON "agent" USING btree ("workspace_id",lower("name")) WHERE "agent"."kind" = 'agent';