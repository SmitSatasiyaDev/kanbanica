// Pure and client-safe. Where the browser goes after the impersonate route
// answers 200. The route always sends "/", but a value from the network is only
// followed when it is a same-origin path, so a changed server answer can never
// become an open redirect.

const FALLBACK = "/";

export function impersonationLandingUrl(body: unknown): string {
  if (typeof body !== "object" || body === null) {
    return FALLBACK;
  }
  const url = (body as { url?: unknown }).url;
  if (typeof url !== "string" || url.length === 0 || url.length > 2048) {
    return FALLBACK;
  }
  if (!url.startsWith("/") || url.startsWith("//") || url.startsWith("/\\")) {
    return FALLBACK;
  }
  for (const char of url) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f || char === "\\") {
      return FALLBACK;
    }
  }
  return url;
}
