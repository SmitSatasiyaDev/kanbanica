import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ORBIT_LINK_FOCUS } from "./orbit-link-focus";
import { workspaceApiUrl } from "./workspaces/workspace-url";

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), "utf8");
}

const ticketsList = read("components/orbit/support/orbit-tickets-list.tsx");
const ticketDetail = read("components/orbit/support/orbit-ticket-detail.tsx");
const helpCenter = read("components/orbit/support/orbit-help-center.tsx");
const workspacesList = read(
  "components/orbit/workspaces/orbit-workspaces-list.tsx"
);
const workspaceDetail = read(
  "components/orbit/workspaces/orbit-workspace-detail.tsx"
);
const overview = read("app/(orbit)/orbit/page.tsx");
const loadError = read("components/orbit/orbit-load-error.tsx");
const composer = read("components/channel/channel-composer.tsx");

describe("ORBIT_LINK_FOCUS", () => {
  it("is the keyboard-only ring the project rule asks for", () => {
    expect(ORBIT_LINK_FOCUS).toContain("focus-visible:ring-2");
    expect(ORBIT_LINK_FOCUS).toContain("focus-visible:ring-base-content");
    expect(ORBIT_LINK_FOCUS).toContain("focus-visible:ring-offset-1");
    expect(ORBIT_LINK_FOCUS).toContain("focus-visible:ring-offset-base-100");
    // A ring on mouse click is not allowed.
    expect(ORBIT_LINK_FOCUS).not.toMatch(/(^|\s)(ring-2|focus:ring)/);
  });
});

describe("workspaceApiUrl", () => {
  it("encodes the id so a crafted %2F id cannot reach another admin path", () => {
    expect(workspaceApiUrl("abc-123")).toBe("/api/admin/workspaces/abc-123");
    expect(workspaceApiUrl("a/../../users")).toBe(
      "/api/admin/workspaces/a%2F..%2F..%2Fusers"
    );
  });
});

describe("wide tables are keyboard-reachable scroll regions (B-I1)", () => {
  it("wraps the tickets table", () => {
    expect(ticketsList).toContain('<OrbitTableScroll label="Support tickets">');
  });

  it("wraps each help center table", () => {
    expect(helpCenter).toContain("<OrbitTableScroll");
  });

  it("wraps the overview recent activity table", () => {
    expect(overview).toContain('<OrbitTableScroll label="Recent activity">');
  });
});

describe("row links share one focus ring (B-I2)", () => {
  it("uses ORBIT_LINK_FOCUS on every link in the lists", () => {
    const uses = (src: string) => src.split("ORBIT_LINK_FOCUS").length - 1;
    // import + usages
    expect(uses(workspacesList)).toBeGreaterThanOrEqual(3);
    expect(uses(workspaceDetail)).toBeGreaterThanOrEqual(2);
    expect(uses(ticketsList)).toBeGreaterThanOrEqual(3);
  });
});

describe("dates use OrbitDateTime (B-M1)", () => {
  it("no list or detail formats a date on its own", () => {
    for (const src of [ticketsList, ticketDetail, helpCenter, workspacesList]) {
      expect(src).not.toContain("toLocaleDateString");
      expect(src).not.toMatch(/new Date\([^)]*\)\.toLocale/);
      expect(src).not.toContain("formatDateTime");
      expect(src).toContain("OrbitDateTime");
    }
  });
});

describe("loading and empty states (B-M2, B-M3)", () => {
  it("tables and detail pages load with skeletons, not a spinner or text", () => {
    expect(ticketsList).not.toContain("Loading…");
    expect(ticketsList).toContain("Skeleton");
    expect(workspacesList).not.toContain("<Spinner");
    expect(workspacesList).toContain("Skeleton");
    expect(workspaceDetail).not.toContain("<Spinner");
    expect(workspaceDetail).toContain("Skeleton");
  });

  it("an active search or tab offers a way out", () => {
    expect(ticketsList).toContain("Clear filters");
    expect(workspacesList).toContain("Clear search");
  });
});

describe("eyebrows follow the rail groups (B-M5)", () => {
  it("none of the Orbit lists or details says Admin", () => {
    for (const src of [ticketDetail, workspaceDetail, workspacesList]) {
      expect(src).not.toContain('eyebrow="Admin"');
    }
    expect(overview).not.toContain('eyebrow="Admin"');
  });

  it("workspaces say People and ticket errors say Support", () => {
    expect(workspacesList).toContain('eyebrow="People"');
    expect(workspaceDetail).toContain('eyebrow="People"');
    expect(ticketDetail).toContain('eyebrow="Support"');
  });
});

describe("load error alert (B-M6)", () => {
  it("has the rounded-xl corners every container has", () => {
    expect(loadError).toContain("rounded-xl");
  });
});

describe("overview (B-M7, B-M11)", () => {
  it("shows Admin or User, never the raw role string", () => {
    expect(overview).not.toContain("{item.role}");
    expect(overview).toContain('"Admin"');
    expect(overview).toContain('"User"');
  });

  it("describes what the overview now covers", () => {
    expect(overview).toContain(
      "Users, workspaces, support, analytics and system health."
    );
    expect(overview).not.toContain("Operator surface");
  });
});

describe("tickets page choice (B-M9)", () => {
  it("keys the page to the search it was chosen for", () => {
    expect(ticketsList).toContain("pageChoice");
    expect(ticketsList).not.toContain("setPage(1)");
  });
});

describe("channel composer attachment chip", () => {
  it("names a truncated file in a title", () => {
    expect(composer).toContain("title={att.file.name}");
  });

  it("sets its own text color from a token and does not overflow", () => {
    expect(composer).toContain("text-base-content");
    expect(composer).toContain("max-w-full");
  });
});
