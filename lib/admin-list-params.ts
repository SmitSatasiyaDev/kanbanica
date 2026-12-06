import { withoutControlCharacters } from "@/lib/orbit/user-list-params";

// Query parameters of the admin list routes (workspaces, tickets, audit log).
// A page that is not a plain number used to reach SQL as OFFSET NaN (a 500),
// and a NUL byte in the search text is rejected by Postgres (also a 500). Bad
// input falls back to a default instead of failing.

export const ADMIN_LIST_PAGE_SIZE = 50;

const MAX_PAGE = 1_000_000;
const MAX_SEARCH_LENGTH = 100;

export type AdminListParams = {
  offset: number;
  page: number;
  pageSize: number;
  // Trimmed, control characters removed. `%` and `_` are left in: the caller
  // matches it with `likeContains` (lib/like.ts), which makes them literal.
  search: string;
};

export function parseAdminListParams(
  searchParams: URLSearchParams
): AdminListParams {
  const rawPage = searchParams.get("page");
  const parsed =
    rawPage !== null && /^\d{1,7}$/u.test(rawPage) ? Number(rawPage) : 1;
  const page = parsed >= 1 && parsed <= MAX_PAGE ? parsed : 1;

  const search = withoutControlCharacters(searchParams.get("search") ?? "")
    .trim()
    .slice(0, MAX_SEARCH_LENGTH);

  return {
    offset: (page - 1) * ADMIN_LIST_PAGE_SIZE,
    page,
    pageSize: ADMIN_LIST_PAGE_SIZE,
    search,
  };
}
