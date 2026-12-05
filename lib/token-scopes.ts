// What an API token or agent may do over MCP. The scopes are a ladder: each
// one allows everything the one before it allows. Pure and client-safe (the
// token and agent dialogs import it), so it must not import the database.

export const TOKEN_SCOPES = ["read", "comment", "tasks", "write"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

/** A stored value that is not one of the four (a typo, "admin", null) is read-only: it fails closed. */
export function parseTokenScope(value: unknown): TokenScope {
  return TOKEN_SCOPES.find((scope) => scope === value) ?? "read";
}

/** True when a token with scope `have` may use a tool that needs `need`. */
export function scopeAllows(have: TokenScope, need: TokenScope): boolean {
  return TOKEN_SCOPES.indexOf(have) >= TOKEN_SCOPES.indexOf(need);
}

export const TOKEN_SCOPE_LABELS: Record<TokenScope, string> = {
  read: "Read only",
  comment: "Read and comment",
  tasks: "Read and edit tasks",
  write: "Full access",
};

export const TOKEN_SCOPE_HELP: Record<TokenScope, string> = {
  read: "See workspaces, projects, tasks, comments and files. Changes nothing.",
  comment:
    "Also post comments (including screenshots on its comments), mark its own notifications read and name its agent session.",
  tasks:
    "Also create and change tasks: status, assignees, tags, links, custom fields, files and archive.",
  write: "Also create projects and lists and manage statuses.",
};

/** Shown to a token that is above read-only but below the tool's tier. */
export const SCOPE_ERROR = "This token's scope doesn't allow this tool.";
