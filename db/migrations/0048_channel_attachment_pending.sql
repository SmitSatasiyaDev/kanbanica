SET LOCAL lock_timeout = '5s';--> statement-breakpoint
DELETE FROM "channel_message_attachment" WHERE "message_id" = 'pending';--> statement-breakpoint
ALTER TABLE "channel_message_attachment" ALTER COLUMN "message_id" DROP NOT NULL;
