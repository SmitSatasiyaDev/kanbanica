// A narrow writer for changes that no person or agent made, such as a GitHub
// webhook moving a card. It is not an Actor: no permission wrapper, no
// `resolveTaskContext` and no service learns a "system" branch. Authorization
// for a system write is the binding itself (a workspace Owner or Admin
// connected the repository and the secret proves the sender), and every system
// write is scoped by the binding's workspace id.
//
// `userId` goes in the plain-text author columns (activity_log.user_id,
// notification.actor_id); `lib/author.ts` names it. `meta` is merged into the
// activity row's meta so a row says where it came from.
export type SystemWriter = {
  userId: "system:github";
  displayName: "GitHub";
  meta: { source: "github"; delivery: string };
};

export function githubWriter(deliveryId: string): SystemWriter {
  return {
    userId: "system:github",
    displayName: "GitHub",
    meta: { source: "github", delivery: deliveryId },
  };
}
