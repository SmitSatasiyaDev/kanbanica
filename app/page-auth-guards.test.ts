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
  ["app/(orbit)/orbit/settings/github/page.tsx", "requireAdmin("],
  ["app/(orbit)/orbit/settings/notifications/page.tsx", "requireAdmin("],
  [`${WORKSPACE_SETTINGS}/general/page.tsx`, "requireWorkspaceAdminPage("],
  [`${WORKSPACE_SETTINGS}/limits/page.tsx`, "requireWorkspaceAdminPage("],
  [`${WORKSPACE_SETTINGS}/integrations/page.tsx`, "requireWorkspaceAdminPage("],
  [`${WORKSPACE_SETTINGS}/members/page.tsx`, "requireWorkspaceAdminPage("],
  [
    `${WORKSPACE_SETTINGS}/card-templates/page.tsx`,
    "requireWorkspaceAdminPage(",
  ],
  [`${SPACE_SETTINGS}/card-templates/page.tsx`, "requireSpaceSettingsPage("],
  [`${SPACE_SETTINGS}/general/page.tsx`, "requireSpaceSettingsPage("],
  [`${SPACE_SETTINGS}/sprints/page.tsx`, "requireSpaceSettingsPage("],
  [`${SPACE_SETTINGS}/custom-fields/page.tsx`, "requireSpaceSettingsPage("],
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

// generateMetadata runs outside the layouts' guards, so it must go through a
// guarded helper in lib/page-metadata.ts rather than read a name itself.
const SPACE_ROUTE = "app/(app)/[workspaceId]/[spaceId]";

const METADATA_CASES: [string, string][] = [
  [`${SPACE_ROUTE}/page.tsx`, "spacePageTitle("],
  [`${SPACE_ROUTE}/list/[listId]/page.tsx`, "listPageTitle("],
  [`${SPACE_ROUTE}/sprint/[sprintId]/page.tsx`, "sprintPageTitle("],
  ["app/(app)/[workspaceId]/task/[taskId]/page.tsx", "taskPageTitle("],
  [`${SPACE_SETTINGS}/general/page.tsx`, "spaceSettingsTitle("],
  [`${SPACE_SETTINGS}/card-templates/page.tsx`, "spaceSettingsTitle("],
];

describe("pages' metadata uses a guarded helper", () => {
  it.each(METADATA_CASES)("%s generateMetadata uses its guarded helper %s", (file, helper) => {
    const source = readFileSync(join(process.cwd(), file), "utf8");
    const metadata = source.slice(
      source.indexOf("export async function generateMetadata"),
      source.indexOf("export default async function")
    );
    expect(metadata).toContain(helper);
    expect(metadata).not.toContain("db.");
  });
});

// The workspace layout renders for guests too; it must not read every channel
// name and serialize it into the client shell.
describe("workspace layout does not load channels", () => {
  it("never selects from channel or passes channels to the shell", () => {
    const source = readFileSync(
      join(process.cwd(), "app/(app)/[workspaceId]/layout.tsx"),
      "utf8"
    );
    expect(source).not.toMatch(/\.from\(\s*channel\s*\)/);
    expect(source).not.toMatch(/channels=\{/);
  });
});

describe("space settings pages guard before any data read", () => {
  it.each([
    ["general", "await db"],
    ["sprints", "await db"],
    ["custom-fields", "getCustomFieldDefinitions("],
    ["card-templates", "listCardTemplates("],
  ])("%s calls the guard before reading data", (page, firstRead) => {
    const source = readFileSync(
      join(process.cwd(), `${SPACE_SETTINGS}/${page}/page.tsx`),
      "utf8"
    );
    const body = source.slice(source.indexOf("export default async function"));
    const guard = body.indexOf("requireSpaceSettingsPage(");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(body.indexOf(firstRead));
  });
});

// The workspace card templates page reads templates and field definitions, so
// the admin guard must come first.
describe("workspace card templates page", () => {
  it("guards before reading templates or fields", () => {
    const source = readFileSync(
      join(process.cwd(), `${WORKSPACE_SETTINGS}/card-templates/page.tsx`),
      "utf8"
    );
    const body = source.slice(source.indexOf("export default async function"));
    const guard = body.indexOf("requireWorkspaceAdminPage(");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(body.indexOf("listCardTemplates("));
    expect(guard).toBeLessThan(body.indexOf("queryFieldDefinitions("));
  });
});

// The Integrations page is hidden, not forbidden, while the platform switch is
// off: it guards first, then 404s before it reads any binding.
describe("workspace Integrations page", () => {
  it("guards, then 404s when the switch is off, before listing bindings", () => {
    const source = readFileSync(
      join(process.cwd(), `${WORKSPACE_SETTINGS}/integrations/page.tsx`),
      "utf8"
    );
    const body = source.slice(source.indexOf("export default async function"));
    const guard = body.indexOf("requireWorkspaceAdminPage(");
    const gate = body.indexOf("isGithubWebhooksEnabled(");
    const notFoundCall = body.indexOf("notFound()");
    const read = body.indexOf("listRepoBindings(");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(gate);
    expect(gate).toBeLessThan(notFoundCall);
    expect(notFoundCall).toBeLessThan(read);
  });
});

// The guard reads the session and hands it back; a page that needs the session
// takes it from there instead of reading it a second time.
describe("pages reuse the guard's session", () => {
  it.each([
    [
      `${WORKSPACE_SETTINGS}/integrations/page.tsx`,
      "requireWorkspaceAdminPage(",
    ],
    [
      `${WORKSPACE_SETTINGS}/card-templates/page.tsx`,
      "requireWorkspaceAdminPage(",
    ],
    [`${SPACE_SETTINGS}/card-templates/page.tsx`, "requireSpaceSettingsPage("],
  ])("%s takes the session from %s", (file, guard) => {
    const source = readFileSync(join(process.cwd(), file), "utf8");
    const body = source.slice(source.indexOf("export default async function"));
    expect(source).not.toContain("getSession(");
    expect(source).not.toContain("next/headers");
    expect(source).not.toContain('from "@/lib/auth"');
    expect(body).toMatch(
      new RegExp(`const \\{ session \\} = await ${guard.replace("(", "\\(")}`)
    );
    expect(body).toContain("webActor(session)");
  });
});

// Page-level query rules that no unit test reaches (the pages render on the
// server and have no harness), pinned by what the source says.
describe("workspace layout and list page queries", () => {
  const read = (file: string) =>
    readFileSync(join(process.cwd(), file), "utf8");

  it("the sidebar lists order lists by firstListOrder, so the copy-source label names the list that is copied", () => {
    const source = read("app/(app)/[workspaceId]/layout.tsx");
    // Active and archived lists: two reads, both with the id tie-break.
    expect(source.match(/\.orderBy\(\.\.\.firstListOrder\(\)\)/g)).toHaveLength(
      2
    );
    expect(source).not.toContain("asc(list.orderIndex)");
  });

  it("the list page loads the viewer's projects with its other queries, and the link, agent and epic reads together", () => {
    const source = read(
      "app/(app)/[workspaceId]/[spaceId]/list/[listId]/page.tsx"
    );
    // Inside the Promise.all of the task-dependent reads...
    const batch = source.slice(
      source.indexOf("subtaskCountRows,"),
      source.indexOf("const [agentsByTaskId, linkSummaries, epicsById]")
    );
    expect(batch).toContain("getAccessibleSpaceIds(");
    // ...and not awaited again on its own.
    expect(source.match(/getAccessibleSpaceIds\(/g)).toHaveLength(1);
    expect(source).toMatch(
      /const \[agentsByTaskId, linkSummaries, epicsById\] = await Promise\.all\(\[\s*loadAgentAssigneesByTask\(taskIds\),\s*loadLinkSummaries\(taskIds, accessibleSpaceIds, spaceId\),\s*loadEpicSummaries\(/
    );
  });
});
