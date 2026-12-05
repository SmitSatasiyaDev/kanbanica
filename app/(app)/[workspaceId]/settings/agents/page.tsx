import { and, asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import type {
  AgentProject,
  AgentRow,
} from "@/components/workspace/agents-settings";
import { AgentsSettings } from "@/components/workspace/agents-settings";
import { PRODUCT_NAME } from "@/config/platform";
import { space } from "@/db/schema";
import { listAgents, MAX_AGENTS_PER_WORKSPACE } from "@/lib/agents";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { isMcpEnabled } from "@/lib/integration-settings";
import { requireWorkspaceAdminPage } from "@/lib/page-guards";

interface AgentsSettingsPageProps {
  params: Promise<{ workspaceId: string }>;
}

export const metadata = { title: `Agents — ${PRODUCT_NAME}` };

export default async function AgentsSettingsPage({
  params,
}: AgentsSettingsPageProps) {
  const { workspaceId } = await params;
  await requireWorkspaceAdminPage(workspaceId);

  if (!(await isMcpEnabled())) {
    notFound();
  }

  const [agents, projectRows] = await Promise.all([
    listAgents(workspaceId),
    db
      .select({
        id: space.id,
        name: space.name,
        isPrivate: space.isPrivate,
      })
      .from(space)
      .where(
        and(eq(space.workspaceId, workspaceId), eq(space.isArchived, false))
      )
      .orderBy(asc(space.orderIndex), asc(space.createdAt)),
  ]);

  const projects: AgentProject[] = projectRows;
  const rows: AgentRow[] = agents.map((a) => ({
    id: a.id,
    name: a.name,
    image: a.image,
    scope: a.scope,
    ownerName: a.ownerName,
    grants: a.grants,
    token: a.token
      ? {
          expiresAt: a.token.expiresAt?.toISOString() ?? null,
          lastUsedAt: a.token.lastUsedAt?.toISOString() ?? null,
        }
      : null,
  }));

  return (
    <AgentsSettings
      agents={rows}
      appUrl={env.APP_URL}
      maxAgents={MAX_AGENTS_PER_WORKSPACE}
      projects={projects}
      workspaceId={workspaceId}
    />
  );
}
