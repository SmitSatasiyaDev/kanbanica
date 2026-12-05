export const JOB_NAMES = {
  EMAIL_EVENTS_PRUNE: "email.events-prune",
  EMAIL_OUTBOX_REAP: "email.outbox-reap",
  EMAIL_SEND: "email.send",
  SCAFFOLD_HEALTHCHECK: "scaffold.healthcheck",
  SPRINT_AUTO_CLOSE: "sprint.auto-close",
  NOTIFICATION_CLEANUP: "notification.cleanup",
  DUE_DATE_REMINDER: "notification.due-date-reminder",
  NOTIFICATION_DIGEST_SCAN: "notification.digest-scan",
  NOTIFICATION_DIGEST_SEND: "notification.digest-send",
  IMPERSONATION_CLEANUP: "impersonation.cleanup",
  SUPPORT_TICKET_AUTO_CLOSE: "support.ticket-auto-close",
  TRASH_AUTO_PURGE: "trash.auto-purge",
  RATE_LIMIT_CLEANUP: "rate-limit.cleanup",
  AGENT_SESSION_SWEEP: "agents.session-sweep",
  GIT_DELIVERY_PRUNE: "git.delivery-prune",
} as const;

// Sprint auto-close is idempotent (it only touches ACTIVE sprints past their end
// date), so it runs hourly instead of once a day: pg-boss does not backfill a
// cron slot missed while the worker was down, and a single 00:00 UTC slot meant
// one missed boot left an overdue sprint ACTIVE for a full extra day (or more).
export const SPRINT_AUTO_CLOSE_CRON = "0 * * * *";

// Trash auto-purge is stateless (it re-queries by deletedAt every run), so a daily
// slot is enough; startWorker() also fires one catch-up run on boot.
export const TRASH_AUTO_PURGE_CRON = "30 2 * * *";

// Rate-limit counters are only useful for the current window; every 15 minutes
// is often enough to keep the table tiny.
export const RATE_LIMIT_CLEANUP_CRON = "*/15 * * * *";

// Webhook delivery ids are only needed for the 8-day replay window, so one pass
// a day is enough.
export const GIT_DELIVERY_PRUNE_CRON = "45 3 * * *";

export type JobName = (typeof JOB_NAMES)[keyof typeof JOB_NAMES];

export interface EmailSendPayload {
  outboxId: string;
}

export type JobPayloads = {
  [JOB_NAMES.EMAIL_EVENTS_PRUNE]: Record<string, never>;
  [JOB_NAMES.EMAIL_OUTBOX_REAP]: Record<string, never>;
  [JOB_NAMES.EMAIL_SEND]: EmailSendPayload;
  [JOB_NAMES.SCAFFOLD_HEALTHCHECK]: Record<string, never>;
  [JOB_NAMES.SPRINT_AUTO_CLOSE]: Record<string, never>;
  [JOB_NAMES.NOTIFICATION_CLEANUP]: Record<string, never>;
  [JOB_NAMES.DUE_DATE_REMINDER]: Record<string, never>;
  [JOB_NAMES.NOTIFICATION_DIGEST_SCAN]: Record<string, never>;
  [JOB_NAMES.NOTIFICATION_DIGEST_SEND]: {
    userId: string;
    windowStart: string;
    windowEnd: string;
  };
  [JOB_NAMES.IMPERSONATION_CLEANUP]: Record<string, never>;
  [JOB_NAMES.SUPPORT_TICKET_AUTO_CLOSE]: { dryRun?: boolean };
  [JOB_NAMES.TRASH_AUTO_PURGE]: Record<string, never>;
  [JOB_NAMES.RATE_LIMIT_CLEANUP]: Record<string, never>;
  [JOB_NAMES.AGENT_SESSION_SWEEP]: Record<string, never>;
  [JOB_NAMES.GIT_DELIVERY_PRUNE]: Record<string, never>;
};
