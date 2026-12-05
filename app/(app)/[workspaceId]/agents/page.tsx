import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AgentsView } from "@/components/agents/agents-view";
import { auth } from "@/lib/auth";
import { isMcpEnabled } from "@/lib/integration-settings";
import { getWorkspaceMembership } from "@/lib/permissions";
import { getAgentsOverview } from "@/lib/services/agents-overview";

interface Props {
  params: Promise<{ workspaceId: string }>;
}

export const metadata = { title: "Agents" };

export default async function AgentsPage({ params }: Props) {
  const { workspaceId } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login");
  }

  if (!(await isMcpEnabled())) {
    notFound();
  }

  const membership = await getWorkspaceMembership(session.user.id, workspaceId);
  if (!membership || membership.role === "GUEST") {
    redirect(`/${workspaceId}`);
  }

  // One clock for the query and for every relative time on the page, so the
  // server render and the hydrated page print the same text.
  const now = new Date();
  const overview = await getAgentsOverview(session.user.id, workspaceId, now);

  return (
    <AgentsView
      generatedAt={now.toISOString()}
      overview={overview}
      workspaceId={workspaceId}
    />
  );
}
