/** Thrown by `orbitFetcher` for any non-2xx response. */
export class OrbitFetchError extends Error {
  status: number;

  constructor(status: number) {
    super(`Request failed with status ${status}`);
    this.name = "OrbitFetchError";
    this.status = status;
  }
}

/** SWR fetcher for the `/api/admin/**` routes used by client Orbit pages. */
export async function orbitFetcher<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new OrbitFetchError(res.status);
  }
  return (await res.json()) as T;
}

/**
 * User-facing text for a failed Orbit load. The admin's session can end while
 * a page is open (signed out elsewhere, banned, demoted), which shows as 401
 * or 403 on the next request.
 */
export function orbitLoadErrorMessage(error: unknown): string {
  if (error instanceof OrbitFetchError) {
    if (error.status === 401 || error.status === 403) {
      return "Your admin access ended. Reload the page to sign in again.";
    }
    if (error.status === 404) {
      return "Not found.";
    }
  }
  return "Couldn't load this page. Try again.";
}
