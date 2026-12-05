// Agent limits and fixed choices that client components need too. This file
// must not import the database or any server-only module: lib/agents.ts
// re-exports these, but a client file cannot import lib/agents.ts.

export const MAX_AGENTS_PER_WORKSPACE = 25;
export const AGENT_NAME_MAX_LENGTH = 60;
export const AGENT_GRANT_LEVELS = ["view", "edit", "full_access"] as const;

export type GrantLevel = (typeof AGENT_GRANT_LEVELS)[number];
