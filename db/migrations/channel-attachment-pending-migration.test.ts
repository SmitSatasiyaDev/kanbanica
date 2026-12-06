import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { channelMessageAttachment } from "@/db/schema";

const dir = __dirname;
const journal = JSON.parse(
  readFileSync(join(dir, "meta/_journal.json"), "utf8")
) as { entries: { idx: number; tag: string }[] };

describe("channel_message_attachment.message_id migration", () => {
  const entry = journal.entries.find((e) =>
    e.tag.endsWith("_channel_attachment_pending")
  );

  it("is registered in the journal and its SQL file exists", () => {
    expect(entry).toBeDefined();
    expect(entry?.tag).toBe("0048_channel_attachment_pending");
    expect(existsSync(join(dir, `${entry?.tag}.sql`))).toBe(true);
  });

  // No row can hold the old placeholder: the foreign key refused it, so the
  // insert never succeeded. The migration deletes nothing, because a deleted
  // row would be the only record of its file's key.
  it("sets a lock timeout first, then drops NOT NULL, and deletes nothing", () => {
    const statements = readFileSync(join(dir, `${entry?.tag}.sql`), "utf8")
      .split("--> statement-breakpoint")
      .map((s) => s.trim());
    expect(statements).toEqual([
      "SET LOCAL lock_timeout = '5s';",
      `ALTER TABLE "channel_message_attachment" ALTER COLUMN "message_id" DROP NOT NULL;`,
    ]);
    expect(statements.join("\n")).not.toMatch(/DELETE/i);
  });

  it("keeps the foreign key to channel_message", () => {
    const sql = readFileSync(join(dir, `${entry?.tag}.sql`), "utf8");
    expect(sql).not.toMatch(/DROP CONSTRAINT/i);
  });

  it("schema column is nullable (an unsent upload has no message yet)", () => {
    expect(getTableColumns(channelMessageAttachment).messageId.notNull).toBe(
      false
    );
  });
});
