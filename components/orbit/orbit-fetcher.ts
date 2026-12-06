/** The longest server error text shown to the admin as is. */
const SERVER_MESSAGE_MAX_LENGTH = 200;

/** Thrown by `orbitFetcher` for any non-2xx response. */
export class OrbitFetchError extends Error {
  status: number;
  /** The `{ error }` text the route returned, or null when it sent none. */
  serverMessage: string | null;

  constructor(status: number, serverMessage: string | null = null) {
    super(`Request failed with status ${status}`);
    this.name = "OrbitFetchError";
    this.status = status;
    this.serverMessage = serverMessage;
  }
}

async function readServerMessage(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: unknown } | null;
    return typeof body?.error === "string" ? body.error : null;
  } catch {
    return null;
  }
}

/**
 * Fetcher for the `/api/admin/**` routes used by client Orbit pages. SWR
 * calls it with the key only; other callers can pass a request `init` (a
 * body, an abort `signal`).
 */
export async function orbitFetcher<T>(
  url: string,
  init?: RequestInit
): Promise<T> {
  const res = await (init ? fetch(url, init) : fetch(url));
  if (!res.ok) {
    throw new OrbitFetchError(res.status, await readServerMessage(res));
  }
  return (await res.json()) as T;
}

/**
 * User-facing text for a failed Orbit load. The admin's session can end while
 * a page is open (signed out elsewhere, banned, demoted), which shows as 401
 * or 403 on the next request. Other 4xx answers (a bad page number, a rate
 * limit) show the text the route sent; a 5xx never does.
 */
export function orbitLoadErrorMessage(error: unknown): string {
  if (error instanceof OrbitFetchError) {
    if (error.status === 401 || error.status === 403) {
      return "Your admin access ended. Reload the page to sign in again.";
    }
    if (error.status === 404) {
      return "Not found.";
    }
    const text = error.serverMessage?.trim();
    if (
      error.status < 500 &&
      text &&
      text.length <= SERVER_MESSAGE_MAX_LENGTH
    ) {
      return text;
    }
  }
  return "Couldn't load this page. Try again.";
}
