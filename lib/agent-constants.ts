// Agent limits and grant levels that client components need. No database
// import, so a "use client" file can import it; lib/agents.ts re-exports these.

export const MAX_AGENTS_PER_WORKSPACE = 25;
export const AGENT_NAME_MAX_LENGTH = 60;
export const AGENT_GRANT_LEVELS = ["view", "edit", "full_access"] as const;

export type GrantLevel = (typeof AGENT_GRANT_LEVELS)[number];
