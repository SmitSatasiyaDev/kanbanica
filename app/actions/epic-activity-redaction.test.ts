import { beforeEach, describe, expect, it, vi } from "vitest";
import { authz, dbState, taskCtx } from "@/test/authz-mock";

// An epic_changed row stores the epic's number and title in its meta. Every
// reader that returns activity meta drops them for an epic the viewer cannot
// open (a private project, or an epic that moved to one), so the feed reads
// "added this to an epic" instead of leaking the title.

const h = vi.hoisted(() => ({ getSession: vi.fn() }));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => unknown) => fn,
}));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/user-timezone", () => ({
  getUserTimezone: vi.fn(async () => "UTC"),
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (importOriginal) =>
  (await import("@/test/authz-mock")).taskContextMock(importOriginal)
);

import { getSpaceActivity } from "@/app/actions/space-activity";
import { getTaskActivity } from "@/app/actions/task";
import { getWorkspaceOverview } from "@/app/actions/workspace-overview";
import { canAccessSpace, requireViewAccess } from "@/lib/permissions";

const meta = {
  from: "e1",
  to: "e2",
  from_title: "Secret old",
  from_number: 3,
  to_title: "Payments",
  to_number: 13,
};
const user = {
  name: "Olivia",
  email: "olivia@example.com",
  image: null,
  agentId: null,
  agentName: null,
  agentImage: null,
  agentParentId: null,
  agentParentName: null,
};
const actor = {
  actorName: "Olivia",
  actorEmail: "olivia@example.com",
  actorImage: null,
  actorAgentId: null,
  actorAgentName: null,
  actorAgentImage: null,
  actorAgentParentId: null,
  actorAgentParentName: null,
};
const base = {
  id: "a1",
  eventType: "epic_changed",
  meta,
  createdAt: new Date("2026-12-01T00:00:00Z"),
};

// e2 is visible to the viewer; e1 sits in a project they cannot open.
const visibleEpic = { id: "e2", seqNumber: 13, title: "Payments" };

// Each reader runs its own selects, then the epic lookup for the page.
// `withLink` adds a link row naming a task in a project the viewer cannot open
// (the 0.12 redaction), which looks that task up before the epic lookup.
type Run = (
  epics: unknown[],
  withLink?: boolean
) => Promise<Record<string, unknown>[]>;
const linkRow = {
  ...base,
  id: "a2",
  eventType: "link_added",
  meta: { targetTaskId: "t9", target_title: "Secret task", target_number: 5 },
};
const lookups = (withLink: boolean | undefined) => (withLink ? [[]] : []);
const readers: { name: string; run: Run }[] = [
  {
    name: "getTaskActivity",
    run: async (epics, withLink) => {
      authz.resolveTaskContext.mockResolvedValue(
        taskCtx({ taskId: "t1", workspaceId: "ws-1", spaceId: "sp-1" })
      );
      dbState.selectQueue = [
        [
          { ...base, userId: "u1", ...user, taskId: "t1" },
          ...(withLink ? [{ ...linkRow, userId: "u1", ...user, taskId: "t1" }] : []),
        ],
        ...lookups(withLink),
        epics,
      ];
      const res = await getTaskActivity("ws-1", "sp-1", "t1");
      return (res as unknown as { logs: Record<string, unknown>[] }).logs;
    },
  },
  {
    name: "getSpaceActivity",
    run: async (epics, withLink) => {
      const shape = {
        taskId: "t1",
        taskTitle: "Fix",
        taskSeq: 7,
        listId: "l1",
        listName: "Backlog",
        ...actor,
      };
      dbState.selectQueue = [
        [
          { ...base, ...shape },
          ...(withLink ? [{ ...linkRow, ...shape }] : []),
        ],
        ...lookups(withLink),
        epics,
      ];
      const res = await getSpaceActivity("ws-1", "sp-1");
      return (res as unknown as { entries: Record<string, unknown>[] }).entries;
    },
  },
  {
    name: "getWorkspaceOverview",
    run: async (epics, withLink) => {
      const shape = {
        taskId: "t1",
        taskSeq: 7,
        taskTitle: "Fix",
        spaceId: "sp-1",
        spaceName: "Web",
        ...actor,
      };
      dbState.selectQueue = [
        // tasks, spaces, sprints, lists, status changes, members
        ...Array.from({ length: 6 }, () => []),
        [
          { ...base, ...shape },
          ...(withLink ? [{ ...linkRow, ...shape }] : []),
        ],
        ...lookups(withLink),
        epics,
      ];
      const res = await getWorkspaceOverview("ws-1");
      return (
        res as unknown as { recentActivity: Record<string, unknown>[] }
      ).recentActivity;
    },
  },
];

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.getSession.mockReset().mockResolvedValue({ user: { id: "u1" } });
  authz.memberships = { "ws-1": "OWNER" };
  authz.spaces = { "sp-1": "ws-1" };
});

describe.each(readers)("$name hides epic titles", ({ run }) => {
  it("keeps the title of an epic the viewer can open and drops the rest", async () => {
    const [row] = await run([visibleEpic]);
    expect(row.meta).toEqual({
      from: "hidden",
      to: "e2",
      to_title: "Payments",
      to_number: 13,
    });
  });

  it("an epic that moved to a private project loses its title and id", async () => {
    const [row] = await run([]);
    expect(row.meta).toEqual({ from: "hidden", to: "hidden" });
  });

  it("also applies the 0.12 link redaction to the same page", async () => {
    const rows = await run([visibleEpic], true);
    const epicRow = rows.find((r) => r.eventType === "epic_changed");
    const link = rows.find((r) => r.eventType === "link_added");
    expect(link?.meta).toEqual({ targetTaskId: "t9" });
    expect(epicRow?.meta).toEqual({
      from: "hidden",
      to: "e2",
      to_title: "Payments",
      to_number: 13,
    });
  });
});

// getAccessibleSpaceIds leaves out archived projects, so the viewer's own
// project (here archived, and let through by the guard) is added to the shared
// set the link redaction, the epic redaction and the search all read. Titles of
// an epic and a link target in that project stay.
describe.each(["getTaskActivity", "getSpaceActivity"] as const)(
  "%s in the reader's own archived project",
  (reader) => {
    const epics = [
      { id: "e1", seqNumber: 3, title: "Secret old" },
      { id: "e2", seqNumber: 13, title: "Payments" },
    ];
    const linkMeta = {
      targetTaskId: "t9",
      target_title: "Same project task",
      target_number: 5,
    };

    const run = async () => {
      authz.archived = ["sp-1"];
      vi.mocked(canAccessSpace).mockResolvedValue(true);
      vi.mocked(requireViewAccess).mockResolvedValue(null);
      const link = { ...linkRow, meta: linkMeta };
      // The link target lookup runs before the epic lookup.
      const located = [{ id: "t9", spaceId: "sp-1" }];
      if (reader === "getTaskActivity") {
        authz.resolveTaskContext.mockResolvedValue(
          taskCtx({ taskId: "t1", workspaceId: "ws-1", spaceId: "sp-1" })
        );
        dbState.selectQueue = [
          [
            { ...base, userId: "u1", ...user, taskId: "t1" },
            { ...link, userId: "u1", ...user, taskId: "t1" },
          ],
          located,
          epics,
        ];
        const res = await getTaskActivity("ws-1", "sp-1", "t1");
        return (res as unknown as { logs: Record<string, unknown>[] }).logs;
      }
      const shape = {
        taskId: "t1",
        taskTitle: "Fix",
        taskSeq: 7,
        listId: "l1",
        listName: "Backlog",
        ...actor,
      };
      dbState.selectQueue = [
        [
          { ...base, ...shape },
          { ...link, ...shape },
        ],
        located,
        epics,
      ];
      const res = await getSpaceActivity("ws-1", "sp-1");
      return (res as unknown as { entries: Record<string, unknown>[] }).entries;
    };

    it("keeps the epic titles", async () => {
      const rows = await run();
      expect(rows.find((r) => r.eventType === "epic_changed")?.meta).toEqual(
        meta
      );
    });

    it("keeps the title of a link target in the same project", async () => {
      const rows = await run();
      expect(rows.find((r) => r.eventType === "link_added")?.meta).toEqual(
        linkMeta
      );
    });
  }
);
