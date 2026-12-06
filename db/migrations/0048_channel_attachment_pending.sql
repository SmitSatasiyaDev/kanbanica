SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "channel_message_attachment" ALTER COLUMN "message_id" DROP NOT NULL;
