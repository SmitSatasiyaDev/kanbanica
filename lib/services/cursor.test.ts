import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  decodeCursor,
  encodeCursor,
  pageOf,
  readCursor,
} from "@/lib/services/cursor";

describe("cursors", () => {
  it("round-trips a position as opaque base64url JSON", () => {
    const raw = encodeCursor("my_tasks", {
      e: "2026-11-05",
      s: null,
      id: "t1",
    });
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(JSON.parse(Buffer.from(raw, "base64url").toString())).toEqual({
      k: "my_tasks",
      e: "2026-11-05",
      s: null,
      id: "t1",
    });
    expect(readCursor("my_tasks", raw)).toEqual({
      e: "2026-11-05",
      s: null,
      id: "t1",
    });
  });

  it("agent_tasks cursors have the my_tasks shape but a kind of their own", () => {
    const raw = encodeCursor("agent_tasks", {
      e: "2026-11-05",
      s: null,
      id: "t1",
    });
    expect(readCursor("agent_tasks", raw)).toEqual({
      e: "2026-11-05",
      s: null,
      id: "t1",
    });
    expect(readCursor("my_tasks", raw)).toBeNull();
    expect(
      readCursor(
        "agent_tasks",
        encodeCursor("my_tasks", { e: null, s: null, id: "t1" })
      )
    ).toBeNull();
  });

  it("round-trips the tag and card-list cursors, each under its own kind", () => {
    const tags = encodeCursor("tags", { n: "area:auth", i: "tag1" });
    expect(readCursor("tags", tags)).toEqual({ n: "area:auth", i: "tag1" });

    const updated = encodeCursor("tasks_updated", {
      u: "2026-12-05 10:00:00.123456+00",
      id: "t1",
    });
    expect(readCursor("tasks_updated", updated)).toEqual({
      u: "2026-12-05 10:00:00.123456+00",
      id: "t1",
    });
    const createdRaw = encodeCursor("tasks_created", {
      c: "2026-12-05T10:00:00.123Z",
      id: "t1",
    });
    expect(readCursor("tasks_created", createdRaw)).toEqual({
      c: "2026-12-05T10:00:00.123Z",
      id: "t1",
    });
    const position = encodeCursor("tasks_position", {
      s: 1000,
      o: 2_147_483_647,
      id: "t1",
    });
    expect(readCursor("tasks_position", position)).toEqual({
      s: 1000,
      o: 2_147_483_647,
      id: "t1",
    });

    // A cursor can't be replayed with another order.
    expect(readCursor("tasks_created", updated)).toBeNull();
    expect(readCursor("tasks_updated", createdRaw)).toBeNull();
    expect(readCursor("tasks_position", updated)).toBeNull();
    expect(readCursor("tags", updated)).toBeNull();
  });

  it("waiting cursors round-trip and reject non-digit w", () => {
    const raw = encodeCursor("waiting", { w: "1796000000000", id: "t1" });
    expect(readCursor("waiting", raw)).toEqual({
      w: "1796000000000",
      id: "t1",
    });
    // Its own kind: a my_tasks cursor can't be replayed on it, nor the reverse.
    expect(
      readCursor(
        "waiting",
        encodeCursor("my_tasks", { e: null, s: null, id: "t1" })
      )
    ).toBeNull();
    expect(readCursor("my_tasks", raw)).toBeNull();
    for (const w of ["", "12ab", "-5", "1.5", "1".repeat(17), " 12"]) {
      expect(
        readCursor("waiting", encodeCursor("waiting", { w, id: "t1" }))
      ).toBeNull();
    }
    expect(
      readCursor("waiting", encodeCursor("waiting", { w: 12, id: "t1" }))
    ).toBeNull();
  });

  it("refuses a tag cursor with a name over 500 characters and a position cursor with a non-integer", () => {
    expect(
      readCursor("tags", encodeCursor("tags", { n: "x".repeat(501), i: "t" }))
    ).toBeNull();
    expect(
      readCursor(
        "tasks_position",
        encodeCursor("tasks_position", { s: 1.5, o: 1, id: "t" })
      )
    ).toBeNull();
  });

  it("refuses a cursor made for another list", () => {
    const raw = encodeCursor("lists", { o: 3, i: "l1" });
    expect(readCursor("projects", raw)).toBeNull();
    expect(readCursor("lists", raw)).toEqual({ o: 3, i: "l1" });
  });

  it.each([
    ["not base64 characters", "%%%"],
    ["empty", ""],
    ["not JSON", Buffer.from("hello").toString("base64url")],
    ["a JSON array", Buffer.from("[1,2]").toString("base64url")],
    [
      "wrong field types",
      Buffer.from(JSON.stringify({ k: "lists", o: "1", i: 5 })).toString(
        "base64url"
      ),
    ],
    [
      "a missing field",
      Buffer.from(JSON.stringify({ k: "lists", o: 1 })).toString("base64url"),
    ],
    [
      "a SQL-looking date",
      Buffer.from(
        JSON.stringify({
          k: "my_tasks",
          e: "x'; drop table task;--",
          s: null,
          id: "t",
        })
      ).toString("base64url"),
    ],
    ["too long", "A".repeat(2000)],
  ])("refuses %s", (_name, raw) => {
    expect(readCursor("my_tasks", raw)).toBeNull();
    expect(readCursor("lists", raw)).toBeNull();
  });

  it("decodeCursor needs the exact shape for the kind", () => {
    const raw = encodeCursor("comments", {
      c: "2026-10-27 10:15:30.123456+00",
      i: "c1",
    });
    expect(readCursor("comments", raw)).toEqual({
      c: "2026-10-27 10:15:30.123456+00",
      i: "c1",
    });
    expect(
      decodeCursor("comments", raw, z.object({ nothing: z.string() }))
    ).toBeNull();
  });

  // A forged cursor must be "Invalid cursor", not a timestamp the database
  // refuses halfway through a query.
  describe("instant cursors are real instants", () => {
    const FORGED = [
      "2026-13-45 99:99:99",
      "2026-13-01 10:00:00+00",
      "2026-02-30 10:00:00+00",
      "2026-12-05 24:00:00+00",
      "2026-12-05 10:60:00+00",
      "2026-12-05 10:00:61+00",
      "2026-12-05 10:00:00+99",
      "2026-12-05 :::...:::",
      "2026-12-05 10:00",
      "0000-12-05 10:00:00+00",
    ];
    const REAL = [
      "2026-12-05 10:00:00+00",
      "2026-12-05 10:00:00.123456+00",
      "2026-12-05T10:00:00.123Z",
      "2026-12-05 10:00:00+05:30",
      "2026-12-05 10:00:00-0800",
      "2026-12-05 10:00:00",
      "2028-02-29 23:59:59.999999+00",
    ];
    const kinds = [
      ["search", (v: string) => ({ u: v, id: "t1" })],
      ["notifications", (v: string) => ({ c: v, i: "n1" })],
      ["comments", (v: string) => ({ c: v, i: "c1" })],
      ["tasks_updated", (v: string) => ({ u: v, id: "t1" })],
      ["tasks_created", (v: string) => ({ c: v, id: "t1" })],
    ] as const;

    it.each(
      kinds.flatMap(([kind, shape]) =>
        FORGED.map((value) => [kind, value, shape] as const)
      )
    )("%s refuses %j", (kind, value, shape) => {
      expect(readCursor(kind, encodeCursor(kind, shape(value)))).toBeNull();
    });

    it.each(
      kinds.flatMap(([kind, shape]) =>
        REAL.map((value) => [kind, value, shape] as const)
      )
    )("%s accepts %j", (kind, value, shape) => {
      expect(readCursor(kind, encodeCursor(kind, shape(value)))).not.toBeNull();
    });

    it("a leap day only exists in a leap year", () => {
      const raw = (value: string) =>
        encodeCursor("search", { u: value, id: "t1" });
      expect(
        readCursor("search", raw("2028-02-29 00:00:00+00"))
      ).not.toBeNull();
      expect(readCursor("search", raw("2027-02-29 00:00:00+00"))).toBeNull();
      expect(readCursor("search", raw("2100-02-29 00:00:00+00"))).toBeNull();
      expect(
        readCursor("search", raw("2000-02-29 00:00:00+00"))
      ).not.toBeNull();
    });
  });

  it("pageOf cuts the extra row and reports more", () => {
    expect(pageOf([1, 2, 3], 2)).toEqual({ items: [1, 2], hasMore: true });
    expect(pageOf([1, 2], 2)).toEqual({ items: [1, 2], hasMore: false });
    expect(pageOf([], 2)).toEqual({ items: [], hasMore: false });
  });
});
