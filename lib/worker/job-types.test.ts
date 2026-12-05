import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SESSION_SWEEP_CRON } from "@/lib/agent-limits";
import { QUEUE_OPTIONS } from "@/lib/worker/ensure-queues";
import { JOB_DESCRIPTIONS } from "@/lib/worker/job-descriptions";
import {
  GIT_DELIVERY_PRUNE_CRON,
  JOB_NAMES,
  RATE_LIMIT_CLEANUP_CRON,
  SPRINT_AUTO_CLOSE_CRON,
  TRASH_AUTO_PURGE_CRON,
} from "@/lib/worker/job-types";

describe("sprint auto-close job registration", () => {
  it("has a queue defined for the job", () => {
    expect(QUEUE_OPTIONS[JOB_NAMES.SPRINT_AUTO_CLOSE]).toBeDefined();
    expect(JOB_NAMES.SPRINT_AUTO_CLOSE).toBe("sprint.auto-close");
  });

  it("runs at least hourly so a missed slot is recovered quickly", () => {
    const [minute, hour] = SPRINT_AUTO_CLOSE_CRON.split(" ");
    expect(minute).toMatch(/^\d+$/);
    expect(hour).toBe("*");
  });
});

describe("trash auto-purge job registration", () => {
  it("has a queue and the agreed name", () => {
    expect(JOB_NAMES.TRASH_AUTO_PURGE).toBe("trash.auto-purge");
    expect(QUEUE_OPTIONS[JOB_NAMES.TRASH_AUTO_PURGE]).toBeDefined();
  });

  it("is scheduled daily", () => {
    const [minute, hour, dom, month, dow] = TRASH_AUTO_PURGE_CRON.split(" ");
    expect(minute).toMatch(/^\d+$/);
    expect(hour).toMatch(/^\d+$/);
    expect([dom, month, dow]).toEqual(["*", "*", "*"]);
  });

  it("startWorker registers the handler, the schedule and a boot-time catch-up run", () => {
    const src = readFileSync(join(import.meta.dirname, "boss.ts"), "utf8");
    expect(src).toContain(
      "work(JOB_NAMES.TRASH_AUTO_PURGE, handleTrashAutoPurge)"
    );
    expect(src).toContain(
      "boss.schedule(JOB_NAMES.TRASH_AUTO_PURGE, TRASH_AUTO_PURGE_CRON"
    );
    expect(src).toContain("boss.send(JOB_NAMES.TRASH_AUTO_PURGE");
  });
});

describe("rate-limit cleanup job registration", () => {
  it("has a queue and the agreed name", () => {
    expect(JOB_NAMES.RATE_LIMIT_CLEANUP).toBe("rate-limit.cleanup");
    expect(QUEUE_OPTIONS[JOB_NAMES.RATE_LIMIT_CLEANUP]).toBeDefined();
  });

  it("runs every 15 minutes", () => {
    expect(RATE_LIMIT_CLEANUP_CRON).toBe("*/15 * * * *");
  });

  it("startWorker registers the handler and the schedule", () => {
    const src = readFileSync(join(import.meta.dirname, "boss.ts"), "utf8");
    expect(src).toContain(
      "work(JOB_NAMES.RATE_LIMIT_CLEANUP, handleRateLimitCleanup)"
    );
    expect(src).toMatch(
      /boss\.schedule\(\s*JOB_NAMES\.RATE_LIMIT_CLEANUP,\s*RATE_LIMIT_CLEANUP_CRON/
    );
  });
});

describe("git delivery prune job registration", () => {
  it("git.delivery-prune has a queue, a description, a schedule and a handler", () => {
    expect(JOB_NAMES.GIT_DELIVERY_PRUNE).toBe("git.delivery-prune");
    expect(QUEUE_OPTIONS[JOB_NAMES.GIT_DELIVERY_PRUNE]).toEqual({
      expireInSeconds: 300,
      policy: "exclusive",
      retryLimit: 0,
    });
    expect(JOB_DESCRIPTIONS[JOB_NAMES.GIT_DELIVERY_PRUNE]).toBe(
      "Deletes GitHub webhook delivery ids older than 8 days. Repeats inside that window are ignored; older pull request events are ignored as stale."
    );
    expect(GIT_DELIVERY_PRUNE_CRON).toBe("45 3 * * *");

    const src = readFileSync(join(import.meta.dirname, "boss.ts"), "utf8");
    expect(src).toContain(
      "work(JOB_NAMES.GIT_DELIVERY_PRUNE, handleGitDeliveryPrune)"
    );
    expect(src).toMatch(
      /boss\.schedule\(\s*JOB_NAMES\.GIT_DELIVERY_PRUNE,\s*GIT_DELIVERY_PRUNE_CRON/
    );
  });
});

describe("agent session sweep job registration", () => {
  it("has a queue, a description and the agreed name", () => {
    expect(JOB_NAMES.AGENT_SESSION_SWEEP).toBe("agents.session-sweep");
    expect(QUEUE_OPTIONS[JOB_NAMES.AGENT_SESSION_SWEEP]).toBeDefined();
    expect(QUEUE_OPTIONS[JOB_NAMES.AGENT_SESSION_SWEEP]?.policy).toBe(
      "exclusive"
    );
    expect(JOB_DESCRIPTIONS[JOB_NAMES.AGENT_SESSION_SWEEP]).toBeTruthy();
  });

  it("registers agents.session-sweep on SESSION_SWEEP_CRON", () => {
    expect(SESSION_SWEEP_CRON).toBe("*/15 * * * *");
    const src = readFileSync(join(import.meta.dirname, "boss.ts"), "utf8");
    expect(src).toContain(
      "work(JOB_NAMES.AGENT_SESSION_SWEEP, handleAgentSessionSweep)"
    );
    expect(src).toMatch(
      /boss\.schedule\(\s*JOB_NAMES\.AGENT_SESSION_SWEEP,\s*SESSION_SWEEP_CRON,\s*\{\}/
    );
  });

  it("also runs once on worker boot", () => {
    const src = readFileSync(join(import.meta.dirname, "boss.ts"), "utf8");
    expect(src).toContain("boss.send(JOB_NAMES.AGENT_SESSION_SWEEP");
  });
});
