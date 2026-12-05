import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { workspace } from "./workspace";

// A GitHub repository bound to a workspace. A signed webhook from the
// repository reaches the app at /api/integrations/github/<id>/webhook; the secret is
// AES-256-GCM ciphertext (lib/crypto.ts), shown once in plain text at
// creation and never returned again. `repo_full_name` is stored lowercase
// (`owner/repo`). `created_by` is plain text, no FK, so it is safe when
// orphaned. Text plus CHECK for the provider, not a pgEnum.
export const gitRepositoryLink = pgTable(
  "git_repository_link",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    provider: text("provider").$type<"github">().notNull().default("github"),
    repoFullName: text("repo_full_name").notNull(),
    webhookSecretEncrypted: text("webhook_secret_encrypted").notNull(),
    // The secret before a rotation, accepted until `previousSecretExpiresAt`
    // so GitHub can be re-pointed without dropping events.
    previousSecretEncrypted: text("previous_secret_encrypted"),
    previousSecretExpiresAt: timestamp("previous_secret_expires_at", {
      withTimezone: true,
    }),
    // True = a git event may move the card's status (by status role).
    autoStatus: boolean("auto_status").notNull().default(true),
    createdBy: text("created_by").notNull(),
    lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("git_repository_link_workspace_repo_unique").on(
      t.workspaceId,
      t.provider,
      t.repoFullName,
    ),
    check("git_repository_link_provider_check", sql`${t.provider} in ('github')`),
    check(
      "git_repository_link_repo_lower_check",
      sql`${t.repoFullName} = lower(${t.repoFullName})`,
    ),
  ],
);

// A delivery log keyed by `received_at`, so it has no created_at/updated_at.
// A row is the claim on one webhook delivery: the same delivery id, or the
// same body under any delivery id, is a repeat. `completed_at` is null until
// the event has been applied; a claim that stays open past a lease is taken
// over by the next delivery. Rows older than the retention window are pruned.
export const gitWebhookDelivery = pgTable(
  "git_webhook_delivery",
  {
    repoLinkId: text("repo_link_id")
      .notNull()
      .references(() => gitRepositoryLink.id, { onDelete: "cascade" }),
    deliveryId: text("delivery_id").notNull(),
    // Hex SHA-256 of the raw body. `X-GitHub-Delivery` is not signed, so the
    // body hash is what stops a captured body replayed under a fresh id.
    bodySha256: text("body_sha256").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({
      name: "git_webhook_delivery_pk",
      columns: [t.repoLinkId, t.deliveryId],
    }),
    uniqueIndex("git_webhook_delivery_body_unique").on(
      t.repoLinkId,
      t.bodySha256,
    ),
    index("git_webhook_delivery_received_idx").on(t.receivedAt),
  ],
);
