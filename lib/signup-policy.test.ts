import { beforeEach, describe, expect, it, vi } from "vitest";

// Who may create a brand-new account while password sign-up is off
// (invite-only). The DB mock ignores WHERE clauses, so the SQL-only guards of
// the email-invite lookup are asserted through the recorded drizzle builders.

const h = vi.hoisted(() => ({
  isPasswordSignupEnabled: vi.fn(),
  hasAnyUser: vi.fn(),
  selectQueue: [] as unknown[][],
  joins: [] as unknown[][],
  eq: vi.fn(),
  and: vi.fn(),
  or: vi.fn(),
  gt: vi.fn(),
  isNull: vi.fn(),
}));

vi.mock("@/lib/integration-settings", () => ({
  isPasswordSignupEnabled: h.isPasswordSignupEnabled,
}));
vi.mock("@/lib/setup", () => ({ hasAnyUser: h.hasAnyUser }));

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "where"]) {
    chain[m] = () => chain;
  }
  chain.innerJoin = (...args: unknown[]) => {
    h.joins.push(args);
    return chain;
  };
  chain.limit = () => Promise.resolve(rows);
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({ db: { select: vi.fn(selectChain) } }));

// Record the conditions the policy builds; the real builders still run.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  h.and.mockImplementation(actual.and);
  h.or.mockImplementation(actual.or);
  h.gt.mockImplementation(actual.gt);
  h.isNull.mockImplementation(actual.isNull);
  return {
    ...actual,
    eq: h.eq,
    and: h.and,
    or: h.or,
    gt: h.gt,
    isNull: h.isNull,
  };
});

import { workspace, workspaceMember } from "@/db/schema";
import { db } from "@/lib/db";
import { evaluateSignup, type SignupInput } from "@/lib/signup-policy";

const NOW = new Date("2026-12-01T12:00:00Z");
const PAST = new Date("2026-11-30T12:00:00Z");

const input = (over: Partial<SignupInput> = {}): SignupInput => ({
  email: "bob@corp.com",
  emailVerified: false,
  pendingJoinToken: null,
  pendingInviteToken: null,
  ...over,
});

// True when some `and(...)` call was built from exactly these `eq(column,
// value)` conditions (any order) plus `extra` non-eq arguments.
function builtAnd(pairs: [unknown, unknown][], extra = 0) {
  const eqOf = (cond: unknown) => {
    const i = h.eq.mock.results.findIndex((r) => r.value === cond);
    return i === -1 ? null : h.eq.mock.calls[i];
  };
  return h.and.mock.calls.some(
    (args: unknown[]) =>
      args.length === pairs.length + extra &&
      pairs.every(([col, val]) =>
        args.some((a) => {
          const c = eqOf(a);
          return c !== null && c[0] === col && c[1] === val;
        })
      )
  );
}

// True when some innerJoin was made onto `table` with the condition
// `eq(left, right)`.
function joinedOn(table: unknown, left: unknown, right: unknown) {
  return h.joins.some(([t, cond]) => {
    if (t !== table) {
      return false;
    }
    const i = h.eq.mock.results.findIndex((r) => r.value === cond);
    if (i === -1) {
      return false;
    }
    const [l, r] = h.eq.mock.calls[i];
    return l === left && r === right;
  });
}

beforeEach(() => {
  h.selectQueue = [];
  h.joins = [];
  vi.mocked(db.select).mockClear();
  for (const fn of [h.eq, h.and, h.or, h.gt, h.isNull]) {
    fn.mockClear();
  }
  h.isPasswordSignupEnabled.mockReset().mockResolvedValue(false);
  h.hasAnyUser.mockReset().mockResolvedValue(true);
});

describe("evaluateSignup", () => {
  it("switch on allows without touching the DB", async () => {
    h.isPasswordSignupEnabled.mockResolvedValue(true);

    const res = await evaluateSignup(input(), NOW);

    expect(res).toEqual({ allowed: true, reason: "open" });
    expect(db.select).not.toHaveBeenCalled();
    expect(h.hasAnyUser).not.toHaveBeenCalled();
  });

  it("empty instance allows (bootstrap)", async () => {
    h.hasAnyUser.mockResolvedValue(false);

    const res = await evaluateSignup(input(), NOW);

    expect(res).toEqual({ allowed: true, reason: "bootstrap" });
    expect(db.select).not.toHaveBeenCalled();
  });

  it("invited email (verified) is allowed", async () => {
    h.selectQueue = [[{ id: "m1" }]];

    const res = await evaluateSignup(
      input({ email: "Bob@Corp.com", emailVerified: true }),
      NOW
    );

    expect(res).toEqual({ allowed: true, reason: "invited_email" });
    expect(
      builtAnd(
        [
          [workspaceMember.email, "bob@corp.com"],
          [workspaceMember.status, "INVITED"],
          [workspace.status, "ACTIVE"],
        ],
        1
      )
    ).toBe(true);
    expect(h.isNull).toHaveBeenCalledWith(workspaceMember.inviteExpiresAt);
    expect(h.gt).toHaveBeenCalledWith(workspaceMember.inviteExpiresAt, NOW);
    // "No expiry OR not yet expired" is one or(), and that or() is the extra
    // argument of the and() above: swapping or for and would require an invite
    // with no expiry and a future expiry at once, which matches nothing.
    expect(h.or).toHaveBeenCalledTimes(1);
    expect(h.or.mock.calls[0]).toEqual([
      h.isNull.mock.results[0].value,
      h.gt.mock.results[0].value,
    ]);
    expect(
      h.and.mock.calls.some((args: unknown[]) =>
        args.includes(h.or.mock.results[0].value)
      )
    ).toBe(true);
    // The workspace status guard only means something if the join ties the
    // invite row to its own workspace.
    expect(joinedOn(workspace, workspace.id, workspaceMember.workspaceId)).toBe(
      true
    );
  });

  it("verified email with no invite row is refused", async () => {
    h.selectQueue = [[]];

    const res = await evaluateSignup(input({ emailVerified: true }), NOW);

    expect(res).toEqual({ allowed: false });
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it("verified email with no invite row falls through to the pending-token path", async () => {
    h.selectQueue = [
      [], // email-invite lookup finds nothing
      [
        {
          status: "INVITED",
          email: null,
          inviteExpiresAt: null,
          workspaceStatus: "ACTIVE",
        },
      ],
    ];

    const res = await evaluateSignup(
      input({ emailVerified: true, pendingInviteToken: "inv_tok-1" }),
      NOW
    );

    expect(res).toEqual({ allowed: true, reason: "invite_token" });
    // First query is the email lookup, second is the token lookup.
    expect(db.select).toHaveBeenCalledTimes(2);
    expect(h.eq).toHaveBeenCalledWith(workspaceMember.inviteToken, "inv_tok-1");
  });

  it("unverified email skips the email-invite lookup", async () => {
    const res = await evaluateSignup(input({ emailVerified: false }), NOW);

    expect(res).toEqual({ allowed: false });
    expect(db.select).not.toHaveBeenCalled();
  });

  describe("pending invite token", () => {
    const row = (over: Record<string, unknown> = {}) => ({
      status: "INVITED",
      email: null,
      inviteExpiresAt: null,
      workspaceStatus: "ACTIVE",
      ...over,
    });
    const run = (r: Record<string, unknown>) => {
      h.selectQueue = [[r]];
      return evaluateSignup(input({ pendingInviteToken: "inv_tok-1" }), NOW);
    };

    it("allows when the invite matches", async () => {
      expect(await run(row())).toEqual({
        allowed: true,
        reason: "invite_token",
      });
      expect(h.eq).toHaveBeenCalledWith(
        workspaceMember.inviteToken,
        "inv_tok-1"
      );
      // The workspace status check only means something if the invite row is
      // joined to its own workspace.
      expect(
        joinedOn(workspace, workspace.id, workspaceMember.workspaceId)
      ).toBe(true);
    });

    it("allows when the invite email equals the new email", async () => {
      expect(await run(row({ email: "bob@corp.com" }))).toEqual({
        allowed: true,
        reason: "invite_token",
      });
    });

    it("compares a mixed-case stored invite email case-insensitively", async () => {
      expect(await run(row({ email: "Bob@Corp.com" }))).toEqual({
        allowed: true,
        reason: "invite_token",
      });
    });

    it("refuses an invite addressed to another email", async () => {
      expect(await run(row({ email: "other@x.io" }))).toEqual({
        allowed: false,
      });
    });

    it("refuses an expired invite", async () => {
      expect(await run(row({ inviteExpiresAt: PAST }))).toEqual({
        allowed: false,
      });
    });

    it("refuses an invite that is already accepted", async () => {
      expect(await run(row({ status: "ACTIVE" }))).toEqual({ allowed: false });
    });

    it("refuses an invite in a workspace being deleted", async () => {
      expect(await run(row({ workspaceStatus: "DELETING" }))).toEqual({
        allowed: false,
      });
    });

    it("refuses an unknown token", async () => {
      h.selectQueue = [[]];
      expect(
        await evaluateSignup(input({ pendingInviteToken: "nope" }), NOW)
      ).toEqual({ allowed: false });
    });
  });

  describe("pending join token (invite link)", () => {
    const link = (over: Record<string, unknown> = {}) => ({
      status: "ACTIVE",
      inviteLinkToken: "tok",
      inviteLinkExpiresAt: null,
      inviteLinkMaxUses: null,
      inviteLinkUses: 0,
      ...over,
    });
    const run = (r: Record<string, unknown>) => {
      h.selectQueue = [[r]];
      return evaluateSignup(input({ pendingJoinToken: "tok" }), NOW);
    };

    it("valid active invite link allows", async () => {
      expect(await run(link())).toEqual({
        allowed: true,
        reason: "invite_link",
      });
      expect(h.eq).toHaveBeenCalledWith(workspace.inviteLinkToken, "tok");
    });

    it("expired or exhausted link refuses", async () => {
      expect(await run(link({ inviteLinkExpiresAt: PAST }))).toEqual({
        allowed: false,
      });
      expect(
        await run(link({ inviteLinkMaxUses: 2, inviteLinkUses: 2 }))
      ).toEqual({ allowed: false });
      expect(await run(link({ status: "DELETING" }))).toEqual({
        allowed: false,
      });
    });

    it("unknown link token refuses", async () => {
      h.selectQueue = [[]];
      expect(
        await evaluateSignup(input({ pendingJoinToken: "gone" }), NOW)
      ).toEqual({ allowed: false });
    });
  });

  it("malformed cookie tokens are ignored", async () => {
    const res = await evaluateSignup(
      input({ pendingJoinToken: "../x", pendingInviteToken: "a/b" }),
      NOW
    );

    expect(res).toEqual({ allowed: false });
    expect(db.select).not.toHaveBeenCalled();
  });
});
