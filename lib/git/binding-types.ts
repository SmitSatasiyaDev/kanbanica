// Client-safe types and limits for GitHub repository bindings. No db import, so
// a client component can `import type` from here without pulling the service in.

export const MAX_REPOSITORIES_PER_WORKSPACE = 20;

// How long the previous webhook secret keeps working after a rotation.
export const SECRET_GRACE_MS = 86_400_000;

// One bound repository as the Integrations page sees it. It never holds a
// secret or a ciphertext: `secretReadable` says whether the current secret can
// still be decrypted (false after APP_SECRET was rotated).
export type RepoBindingView = {
  id: string;
  repoFullName: string;
  autoStatus: boolean;
  webhookUrl: string;
  lastDeliveryAt: string | null;
  secretReadable: boolean;
  // ISO time until which the previous secret still works; null when there is
  // none or it has expired.
  previousSecretActiveUntil: string | null;
  createdAt: string;
};
