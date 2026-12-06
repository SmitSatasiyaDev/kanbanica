// A mutating call to /api/admin/**. It throws an Error whose message is the
// server's `error` text, so callers can pass it straight to a toast. A network
// failure or a non-JSON reply falls back to `fallback`.
export async function sendJson<T = unknown>(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body: unknown,
  fallback: string
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers:
        body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(fallback);
  }

  const json = (await res.json().catch(() => null)) as
    | (T & { error?: unknown })
    | null;
  if (!res.ok) {
    const message =
      json && typeof json.error === "string" && json.error
        ? json.error
        : fallback;
    throw new Error(message);
  }
  return json as T;
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
