-- Removes project (space_member) and channel (channel_member) rows of users who are
-- no longer ACTIVE members of the workspace that owns the project or channel. These
-- rows grant nothing while the user is outside the workspace, but they silently
-- restored the old access when the user rejoined. removeMember now deletes them;
-- this cleans up rows left by earlier removals. Removed rows are copied first into
-- space_member_orphans_backup_0043 and channel_member_orphans_backup_0043.
--   restore: follow DEPLOYMENT.md, "The 0043 backup tables" (named columns,
--            ON CONFLICT DO NOTHING, only rows whose project or channel still exists);
--            never a positional INSERT ... SELECT *.
--   drop the backups once the release is verified.
CREATE TABLE IF NOT EXISTS "space_member_orphans_backup_0043" AS SELECT sm.* FROM "space_member" sm INNER JOIN "space" s ON s."id" = sm."space_id" WHERE NOT EXISTS (SELECT 1 FROM "workspace_member" wm WHERE wm."workspace_id" = s."workspace_id" AND wm."user_id" = sm."user_id" AND wm."status" = 'ACTIVE');--> statement-breakpoint
DELETE FROM "space_member" sm USING "space" s WHERE s."id" = sm."space_id" AND NOT EXISTS (SELECT 1 FROM "workspace_member" wm WHERE wm."workspace_id" = s."workspace_id" AND wm."user_id" = sm."user_id" AND wm."status" = 'ACTIVE');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "channel_member_orphans_backup_0043" AS SELECT cm.* FROM "channel_member" cm INNER JOIN "channel" c ON c."id" = cm."channel_id" WHERE NOT EXISTS (SELECT 1 FROM "workspace_member" wm WHERE wm."workspace_id" = c."workspace_id" AND wm."user_id" = cm."user_id" AND wm."status" = 'ACTIVE');--> statement-breakpoint
DELETE FROM "channel_member" cm USING "channel" c WHERE c."id" = cm."channel_id" AND NOT EXISTS (SELECT 1 FROM "workspace_member" wm WHERE wm."workspace_id" = c."workspace_id" AND wm."user_id" = cm."user_id" AND wm."status" = 'ACTIVE');
