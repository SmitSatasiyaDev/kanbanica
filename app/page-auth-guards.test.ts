import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A page segment can render without its layout re-running, so each page must
// call its own guard instead of relying on the layout.
const LIST_SETTINGS = "app/(app)/[workspaceId]/[spaceId]/list/[listId]/settings";
const WORKSPACE_SETTINGS = "app/(app)/[workspaceId]/settings";
const SPACE_SETTINGS = "app/(app)/[workspaceId]/[spaceId]/settings";

const CASES: [string, string][] = [
  ["app/(orbit)/orbit/page.tsx", "requireAdmin("],
  ["app/(orbit)/orbit/email/page.tsx", "requireAdmin("],
  ["app/(orbit)/orbit/queues/page.tsx", "requireAdmin("],
  ["app/(orbit)/orbit/queues/[name]/page.tsx", "requireAdmin("],
  ["app/(orbit)/orbit/integrations/page.tsx", "requireAdmin("],
  ["app/(orbit)/orbit/settings/page.tsx", "requireAdmin("],
  ["app/(orbit)/orbit/settings/authentication/page.tsx", "requireAdmin("],
  ["app/(orbit)/orbit/settings/mcp/page.tsx", "requireAdmin("],
  ["app/(orbit)/orbit/settings/notifications/page.tsx", "requireAdmin("],
  [`${WORKSPACE_SETTINGS}/general/page.tsx`, "requireWorkspaceAdminPage("],
  [`${WORKSPACE_SETTINGS}/limits/page.tsx`, "requireWorkspaceAdminPage("],
  [`${WORKSPACE_SETTINGS}/members/page.tsx`, "requireWorkspaceAdminPage("],
  [`${SPACE_SETTINGS}/members/page.tsx`, "requireSpaceSettingsPage("],
  [`${LIST_SETTINGS}/general/page.tsx`, "requireListSettingsPage("],
  [`${LIST_SETTINGS}/statuses/page.tsx`, "requireListSettingsPage("],
];

describe("pages call their own auth guard", () => {
  it.each(CASES)("%s calls %s", (file, guard) => {
    const source = readFileSync(join(process.cwd(), file), "utf8");
    expect(source).toContain(guard);
  });
});
