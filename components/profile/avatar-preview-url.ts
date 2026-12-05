// The preview URL for an avatar upload response. The signed-in user's route
// returns `{ url }`; the agent route returns `{ image }`, a storage key that is
// served from /api/files. Anything else leaves the current preview alone.
export function avatarPreviewUrl(data: unknown): string | null {
  if (!data || typeof data !== "object") {
    return null;
  }
  const { url, image } = data as { image?: unknown; url?: unknown };
  if (typeof url === "string" && url) {
    return url;
  }
  if (typeof image === "string" && image) {
    return `/api/files/${image}`;
  }
  return null;
}
