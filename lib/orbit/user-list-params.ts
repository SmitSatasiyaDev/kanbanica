// Pure and client-safe: no imports. Parses and builds the query string of
// /orbit/users, so the page, the pagination links and the tests agree.

export type OrbitUserStatus = "all" | "active" | "banned";

export const ORBIT_USERS_PAGE_SIZE = 50;

const MAX_QUERY_LENGTH = 100;
const MAX_PAGE = 1_000_000;
const STATUSES: readonly OrbitUserStatus[] = ["all", "active", "banned"];

export type OrbitUserListParams = {
  q: string;
  status: OrbitUserStatus;
  page: number;
};

type SearchParams = Record<string, string | string[] | undefined>;

// A repeated parameter (`?q=a&q=b`) arrives as an array. It is ambiguous, so
// it counts as missing.
function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

// Postgres rejects a NUL (0x00) in a text parameter, which was a 500 for
// `?q=%00`. Tabs and newlines mean nothing in a name or email search either.
export function withoutControlCharacters(value: string): string {
  return [...value]
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f;
    })
    .join("");
}

export function parseOrbitUserListParams(
  sp: SearchParams
): OrbitUserListParams {
  const q = withoutControlCharacters(single(sp.q) ?? "")
    .trim()
    .slice(0, MAX_QUERY_LENGTH);

  const rawStatus = single(sp.status);
  const status = STATUSES.find((s) => s === rawStatus) ?? "all";

  const rawPage = single(sp.page);
  const parsedPage =
    rawPage !== undefined && /^\d{1,7}$/u.test(rawPage) ? Number(rawPage) : 1;
  const page = parsedPage >= 1 && parsedPage <= MAX_PAGE ? parsedPage : 1;

  return { page, q, status };
}

export function orbitUsersHref(p: OrbitUserListParams): string {
  const query = new URLSearchParams();
  if (p.q) {
    query.set("q", p.q);
  }
  if (p.status !== "all") {
    query.set("status", p.status);
  }
  if (p.page > 1) {
    query.set("page", String(p.page));
  }
  const qs = query.toString();
  return qs ? `/orbit/users?${qs}` : "/orbit/users";
}
