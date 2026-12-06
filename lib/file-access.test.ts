import { beforeEach, describe, expect, it, vi } from "vitest";

const { selectMock, membershipMock, accessibleMock, built } = vi.hoisted(
  () => ({
    selectMock: vi.fn(),
    membershipMock: vi.fn(),
    accessibleMock: vi.fn(),
    // Plain records (not vi.fn) so vi.resetAllMocks() leaves the real
    // builders in place.
    built: {
      eq: [] as { args: unknown[]; result: unknown }[],
      and: [] as unknown[][],
    },
  })
);

vi.mock("@/lib/db", () => ({ db: { select: selectMock } }));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceMembership: membershipMock,
  getAccessibleSpaceIds: accessibleMock,
}));
// Record the conditions the code builds; the real builders still run.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  return {
    ...actual,
    eq: (...args: Parameters<typeof actual.eq>) => {
      const result = actual.eq(...args);
      built.eq.push({ args, result });
      return result;
    },
    and: (...args: Parameters<typeof actual.and>) => {
      built.and.push(args);
      return actual.and(...args);
    },
  };
});

import {
  channel,
  channelMember,
  channelMessage,
  channelMessageAttachment,
} from "@/db/schema";
import { canReadStoredFile } from "@/lib/file-access";

// True when some `and(...)` call was built from exactly these `eq(column,
// value)` conditions (any order, nothing extra).
function builtAnd(pairs: [unknown, unknown][]) {
  const eqOf = (cond: unknown) =>
    built.eq.find((e) => e.result === cond)?.args ?? null;
  return built.and.some(
    (args) =>
      args.length === pairs.length &&
      pairs.every(([col, val]) =>
        args.some((a) => {
          const c = eqOf(a);
          return c !== null && c[0] === col && c[1] === val;
        })
      )
  );
}

// Makes db.select() return a chain that resolves to `rows` at .limit().
function queueRows(...results: unknown[][]) {
  for (const rows of results) {
    const chain: Record<string, unknown> = {};
    for (const m of ["from", "innerJoin", "leftJoin", "where"]) {
      chain[m] = () => chain;
    }
    chain.limit = () => Promise.resolve(rows);
    selectMock.mockReturnValueOnce(chain);
  }
}

const ATT_KEY = "attachments/w1/t1/a1/file.png";

function attachmentRow(over: Record<string, unknown> = {}) {
  return {
    workspaceId: "w1",
    taskSpaceId: "s-task",
    listSpaceId: "s1",
    deletedAt: null,
    workspaceStatus: "ACTIVE",
    ...over,
  };
}

// accessibleMock(userId, workspaceId, archivedOnly?)
function spacesVisible(active: string[], archived: string[] = []) {
  accessibleMock.mockImplementation(
    async (_u: string, _w: string, archivedOnly?: boolean) =>
      archivedOnly ? archived : active
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  built.eq.length = 0;
  built.and.length = 0;
});

describe("canReadStoredFile: key shape", () => {
  it("allows avatars for any signed-in user", async () => {
    expect(await canReadStoredFile("u1", "avatars/u2/abc.webp")).toBe(true);
    expect(selectMock).not.toHaveBeenCalled();
  });

  it.each([
    "avatars/../attachments/w1/t1/a1/f.png",
    "attachments/w1/../w2/t/a/f.png",
    "/attachments/w1/t1/a1/f.png",
    "attachments\\w1\\t1\\a1\\f.png",
    "attachments//w1/t1/a1/f.png",
    "attachments/w1/t1/a1/",
    "",
  ])("refuses odd key %j", async (key) => {
    expect(await canReadStoredFile("u1", key)).toBe(false);
    expect(selectMock).not.toHaveBeenCalled();
  });

  it("does not treat dots inside a file name as traversal", async () => {
    // "report..final.pdf" and the sanitised "../../x" upload name are normal
    // file names, so the key goes on to the attachment lookup.
    for (const key of [
      "attachments/w1/t1/a1/report..final.pdf",
      "attachments/w1/t1/a1/.._.._report.html",
    ]) {
      selectMock.mockClear();
      queueRows([]);
      expect(await canReadStoredFile("u1", key)).toBe(false);
      expect(selectMock).toHaveBeenCalledTimes(1);
    }
  });

  it("refuses a lone '.' segment", async () => {
    expect(await canReadStoredFile("u1", "attachments/w1/./t1/a1/f.png")).toBe(
      false
    );
    expect(selectMock).not.toHaveBeenCalled();
  });

  it("refuses an unknown prefix", async () => {
    expect(await canReadStoredFile("u1", "secrets/w1/file.png")).toBe(false);
    expect(selectMock).not.toHaveBeenCalled();
  });
});

describe("canReadStoredFile: task attachments", () => {
  it("refuses when there is no attachment row", async () => {
    queueRows([]);
    expect(await canReadStoredFile("u1", ATT_KEY)).toBe(false);
  });

  it("refuses when the user cannot access the space", async () => {
    queueRows([attachmentRow()]);
    spacesVisible(["other"], ["other-archived"]);
    expect(await canReadStoredFile("u1", ATT_KEY)).toBe(false);
  });

  it("allows when the space is accessible", async () => {
    queueRows([attachmentRow()]);
    spacesVisible(["s1"]);
    expect(await canReadStoredFile("u1", ATT_KEY)).toBe(true);
  });

  it("allows an archived space the user can access", async () => {
    queueRows([attachmentRow()]);
    spacesVisible([], ["s1"]);
    expect(await canReadStoredFile("u1", ATT_KEY)).toBe(true);
  });

  it("uses the task's own space for a listless task", async () => {
    queueRows([attachmentRow({ listSpaceId: null, taskSpaceId: "s-task" })]);
    spacesVisible(["s-task"]);
    expect(await canReadStoredFile("u1", ATT_KEY)).toBe(true);
  });

  it("refuses when no space can be resolved", async () => {
    queueRows([attachmentRow({ listSpaceId: null, taskSpaceId: null })]);
    spacesVisible(["s1"]);
    expect(await canReadStoredFile("u1", ATT_KEY)).toBe(false);
  });

  it("refuses when the workspace is not active", async () => {
    queueRows([attachmentRow({ workspaceStatus: "DELETING" })]);
    spacesVisible(["s1"]);
    expect(await canReadStoredFile("u1", ATT_KEY)).toBe(false);
  });

  it.each([
    ["OWNER", true],
    ["ADMIN", true],
    ["MEMBER", false],
    ["GUEST", false],
  ])("trashed task: %s -> %s", async (role, expected) => {
    queueRows([attachmentRow({ deletedAt: new Date() })]);
    spacesVisible(["s1"]);
    membershipMock.mockResolvedValue({ role });
    expect(await canReadStoredFile("u1", ATT_KEY)).toBe(expected);
  });

  it("trashed task: refuses a non-member", async () => {
    queueRows([attachmentRow({ deletedAt: new Date() })]);
    membershipMock.mockResolvedValue(null);
    expect(await canReadStoredFile("u1", ATT_KEY)).toBe(false);
  });
});

describe("canReadStoredFile: channel files", () => {
  const KEY = "channels/w1/abc.png";

  function fileRow(over: Record<string, unknown> = {}) {
    return {
      uploadedBy: "u2",
      channelId: "c1",
      channelWorkspaceId: "w1",
      ...over,
    };
  }

  it("allows an active member", async () => {
    queueRows([fileRow()], [{ status: "ACTIVE" }]);
    membershipMock.mockResolvedValue({ role: "MEMBER" });
    expect(await canReadStoredFile("u1", KEY)).toBe(true);
    expect(membershipMock).toHaveBeenCalledWith("u1", "w1");
  });

  // The file's channel (and so its workspace and membership rule) comes from
  // the attachment's message, never from the key. The mock ignores joins, so
  // pin the two join conditions the lookup builds.
  it("derives the channel through the attachment's message", async () => {
    queueRows([fileRow()], [{ status: "ACTIVE" }]);
    membershipMock.mockResolvedValue({ role: "MEMBER" });
    await canReadStoredFile("u1", KEY);

    const builtEq = (col: unknown, val: unknown) =>
      built.eq.some((e) => e.args[0] === col && e.args[1] === val);
    expect(
      builtEq(channelMessage.id, channelMessageAttachment.messageId)
    ).toBe(true);
    expect(builtEq(channel.id, channelMessage.channelId)).toBe(true);
  });

  it("refuses a non-member", async () => {
    queueRows([fileRow()], [{ status: "ACTIVE" }]);
    membershipMock.mockResolvedValue(null);
    expect(await canReadStoredFile("u1", KEY)).toBe(false);
  });

  it("refuses a file whose message was deleted, even for the owner", async () => {
    queueRows([fileRow({ messageDeleted: true })], [{ status: "ACTIVE" }]);
    membershipMock.mockResolvedValue({ role: "OWNER" });
    expect(await canReadStoredFile("u1", KEY)).toBe(false);
  });

  it("allows a file whose message is not deleted", async () => {
    queueRows([fileRow({ messageDeleted: false })], [{ status: "ACTIVE" }]);
    membershipMock.mockResolvedValue({ role: "MEMBER" });
    expect(await canReadStoredFile("u1", KEY)).toBe(true);
  });

  it("refuses when no attachment row exists", async () => {
    queueRows([]);
    membershipMock.mockResolvedValue({ role: "OWNER" });
    expect(await canReadStoredFile("u1", KEY)).toBe(false);
  });

  it("refuses when the workspace is not active", async () => {
    queueRows([fileRow()], [{ status: "DELETING" }]);
    membershipMock.mockResolvedValue({ role: "OWNER" });
    expect(await canReadStoredFile("u1", KEY)).toBe(false);
  });

  it("refuses a channel of another workspace than the key", async () => {
    queueRows([fileRow({ channelWorkspaceId: "w2" })], [{ status: "ACTIVE" }]);
    membershipMock.mockResolvedValue({ role: "OWNER" });
    expect(await canReadStoredFile("u1", KEY)).toBe(false);
    expect(membershipMock).not.toHaveBeenCalled();
  });

  it("guest: allows a channel member", async () => {
    queueRows([fileRow()], [{ status: "ACTIVE" }], [{ role: "MEMBER" }]);
    membershipMock.mockResolvedValue({ role: "GUEST" });
    expect(await canReadStoredFile("u1", KEY)).toBe(true);
    // The lookup is the caller's own row in this file's channel.
    expect(
      builtAnd([
        [channelMember.channelId, "c1"],
        [channelMember.userId, "u1"],
      ])
    ).toBe(true);
  });

  it("guest: refuses a non-member of the channel", async () => {
    queueRows([fileRow()], [{ status: "ACTIVE" }], []);
    membershipMock.mockResolvedValue({ role: "GUEST" });
    expect(await canReadStoredFile("u1", KEY)).toBe(false);
  });

  it("pending upload: only the uploader", async () => {
    const pending = { channelId: null, channelWorkspaceId: null };

    queueRows([fileRow({ ...pending, uploadedBy: "u1" })], [
      { status: "ACTIVE" },
    ]);
    membershipMock.mockResolvedValue({ role: "GUEST" });
    expect(await canReadStoredFile("u1", KEY)).toBe(true);
    expect(membershipMock).toHaveBeenCalledWith("u1", "w1");

    queueRows([fileRow({ ...pending, uploadedBy: "u2" })], [
      { status: "ACTIVE" },
    ]);
    membershipMock.mockResolvedValue({ role: "OWNER" });
    expect(await canReadStoredFile("u1", KEY)).toBe(false);
  });
});
