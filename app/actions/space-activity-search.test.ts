import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authz, dbState } from "@/test/authz-mock";

// The project activity search must not turn the feed into an oracle for the
// titles the redaction hides: a link or dependency row's meta names another
// task, so the search leaves those names out for those events.

const h = vi.hoisted(() => ({ getSession: vi.fn(), and: vi.fn() }));

// The mocked db never evaluates WHERE, so the search is proved by rendering
// the condition the action built. The real builder still runs.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.and.mockImplementation(actual.and);
  return { ...actual, and: h.and };
});
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());

import { getSpaceActivity } from "@/app/actions/space-activity";
import { canAccessSpace } from "@/lib/permissions";

const renderedWhere = () =>
  new PgDialect().sqlToQuery(h.and.mock.results.at(-1)?.value);

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.and.mockClear();
  h.getSession.mockReset().mockResolvedValue({ user: { id: "u1" } });
  authz.memberships = { "ws-1": "MEMBER" };
  authz.perms = { "ws-1/sp-1": "view" };
});

describe("getSpaceActivity search", () => {
  it("does not match the names a link or dependency row holds about another task", async () => {
    await getSpaceActivity("ws-1", "sp-1", { search: "Secret plan" });

    const where = renderedWhere();
    expect(where.params).toContain("%Secret plan%");
    // For link_*, dependency_* and marked_duplicate events the searched text
    // is the meta with the other task's names removed...
    expect(where.sql).toContain("'^(link_|dependency_|marked_duplicate$)'");
    expect(where.sql).toContain(
      `"meta"::jsonb - array['target_title','target_number','depends_on_task_title']`
    );
    // ...and every other event's meta is searched whole, as before.
    expect(where.sql).toMatch(/else "activity_log"\."meta"::text end ILIKE/);
  });

  it("matches an epic_changed row's epic titles only for epics the viewer can open", async () => {
    await getSpaceActivity("ws-1", "sp-1", { search: "Secret epic" });

    const where = renderedWhere();
    // The viewer's own projects bound the "can open" test.
    expect(where.params).toContain("sp-1");
    // Each side's stored id, title and number stay in the searched text only
    // when that side's epic is live, an epic and in one of those projects...
    expect(where.sql).toContain(
      `when "activity_log"."event_type" = 'epic_changed' then`
    );
    expect(where.sql).toContain(`array['from','from_title','from_number']`);
    expect(where.sql).toContain(`array['to','to_title','to_number']`);
    expect(where.sql).toContain(`"meta"::jsonb->>'from'`);
    expect(where.sql).toContain(`"meta"::jsonb->>'to'`);
    expect(where.sql).toContain(`"epic_row"."type" = 'epic'`);
  });

  it("counts the project being read as open even when it is archived", async () => {
    // getAccessibleSpaceIds leaves archived projects out; the search must
    // still match the epic titles of the reader's own project.
    authz.archived = ["sp-1"];
    vi.mocked(canAccessSpace).mockResolvedValue(true);

    await getSpaceActivity("ws-1", "sp-1", { search: "Secret epic" });

    // With no open project the epic titles drop out of the searched text.
    const where = renderedWhere();
    expect(where.sql).toContain(`"epic_row"."type" = 'epic'`);
    expect(where.sql).not.toContain("case when false then");
  });

  it("still matches a link row on what the viewer always sees", async () => {
    await getSpaceActivity("ws-1", "sp-1", { search: "Fix login" });

    const where = renderedWhere();
    // The row's own task title, the actor, the list and the event type.
    expect(where.sql).toContain(`"task"."title" ilike`);
    expect(where.sql).toContain(`"list"."name" ilike`);
    expect(where.sql).toContain(
      `replace("activity_log"."event_type", '_', ' ') ILIKE`
    );
  });

  it("adds no meta condition without a search", async () => {
    await getSpaceActivity("ws-1", "sp-1");

    expect(renderedWhere().sql).not.toContain("jsonb");
  });
});
