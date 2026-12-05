import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A row written by the GitHub webhook has user id `system:github`, which has no
// `user` row. Every reader of activity or notification rows must hand the id to
// `authorDisplay`, or the row reads "Deleted User" (or "Someone"). These are
// source-level checks, since the readers are server actions and client
// components with no common test seam.

const root = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");

// The text of every `authorDisplay({ ... })` call in a file.
function calls(source: string): string[] {
  const found: string[] = [];
  let from = 0;
  while (true) {
    const at = source.indexOf("authorDisplay({", from);
    if (at === -1) {
      return found;
    }
    const end = source.indexOf("})", at);
    found.push(source.slice(at, end + 2));
    from = end;
  }
}

describe("readers of activity and notification rows pass the author's user id", () => {
  it.each([
    ["components/common/author-name.tsx", "userId: a.actorUserId"],
    ["components/notifications/notification-author.tsx", "userId: n.actorId"],
    ["components/task/task-activity-feed.tsx", "userId: entry.userId"],
  ])("%s", (file, expected) => {
    const named = calls(read(file)).filter((c) =>
      /userName: (?!null)/u.test(c)
    );
    expect(named.length).toBeGreaterThan(0);
    // The comment author call has no system id to pass: only comments are
    // exempt, and they are the one call that names `comment.`.
    const rowCalls = named.filter((c) => !c.includes("comment."));
    expect(rowCalls.length).toBeGreaterThan(0);
    for (const call of rowCalls) {
      expect(call).toContain(expected);
    }
  });

  it("the project activity and workspace overview selects carry the user id", () => {
    for (const file of [
      "app/actions/space-activity.ts",
      "app/actions/workspace-overview.ts",
    ]) {
      expect(read(file)).toContain("actorUserId: activityLog.userId");
    }
  });

  it("the task activity action names a system actor and the feed filter gets the user id", () => {
    const action = read("app/actions/task.ts");
    expect(action).toContain("systemActorName(l.userId)");
    const feed = read("components/task/task-activity-feed.tsx");
    expect(feed).toMatch(
      /matchesAuthorFilter\(\s*feedItemAgentId\(item\),\s*activeFilter,\s*feedItemUserId\(item\)/u
    );
  });

  it("the avatar props of a system row are the system name with no email or image", () => {
    const source = read("components/common/author-name.tsx");
    expect(source).toContain('display.type === "system"');
  });
});
