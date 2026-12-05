import { AgentsView } from "@/components/agents/agents-view";
import { requireAgentsPage } from "@/lib/page-guards";
import { webActor } from "@/lib/services/actor";
import { getAgentsOverview } from "@/lib/services/agents-overview";

interface Props {
  params: Promise<{ workspaceId: string }>;
}

export const metadata = { title: "Agents" };

export default async function AgentsPage({ params }: Props) {
  const { workspaceId } = await params;
  const { userId } = await requireAgentsPage(workspaceId);

  // One clock for the query and for every relative time on the page, so the
  // server render and the hydrated page print the same text.
  const now = new Date();
  const overview = await getAgentsOverview(
    webActor({ user: { id: userId } }),
    workspaceId,
    now
  );

  return (
    <AgentsView
      generatedAt={now.toISOString()}
      overview={overview}
      workspaceId={workspaceId}
    />
  );
}
