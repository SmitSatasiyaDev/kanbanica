CREATE TABLE "agent" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"owner_user_id" text NOT NULL,
	"name" text NOT NULL,
	"image" text,
	"scope" text DEFAULT 'write' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_space_grant" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" text NOT NULL,
	"space_id" text NOT NULL,
	"level" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_space_grant_unique" UNIQUE("agent_id","space_id")
);
--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "reporter_agent_id" text;--> statement-breakpoint
ALTER TABLE "activity_log" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "actor_agent_id" text;--> statement-breakpoint
ALTER TABLE "api_token" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_space_grant" ADD CONSTRAINT "agent_space_grant_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_space_grant" ADD CONSTRAINT "agent_space_grant_space_id_space_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."space"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_workspace_id_idx" ON "agent" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "agent_owner_user_id_idx" ON "agent" USING btree ("owner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_workspace_name_unique" ON "agent" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
ALTER TABLE "api_token" ADD CONSTRAINT "api_token_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_token_agent_id_idx" ON "api_token" USING btree ("agent_id");