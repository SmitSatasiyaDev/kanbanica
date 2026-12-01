// Pure helpers for judging APP_SECRET strength. No imports from lib/env, so
// lib/env.ts can use them without a cycle.

export const APP_SECRET_MIN_LENGTH = 32;

export const APP_SECRET_SHORT_WARNING =
  "[env] APP_SECRET is shorter than 32 characters. Generate a stronger one with `openssl rand -hex 32`. Changing it signs every user out and makes secrets saved in Settings → Integrations unreadable, so re-enter them afterwards.";

export function isAppSecretTooShort(secret: string): boolean {
  return secret.length < APP_SECRET_MIN_LENGTH;
}
