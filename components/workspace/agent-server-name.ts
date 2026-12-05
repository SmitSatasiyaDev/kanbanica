// The MCP server name an agent's setup command registers under, so two agents
// (or an agent and the user's own token) don't overwrite each other in
// `claude mcp add`. "Release Bot" becomes "kanbanica-release-bot".
export function agentServerName(agentName: string): string {
  const slug = agentName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `kanbanica-${slug || "agent"}`;
}
