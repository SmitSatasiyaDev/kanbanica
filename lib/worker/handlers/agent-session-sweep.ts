import type { Job } from "pg-boss";
import { sweepAgentSessions } from "@/lib/agent-session-sweep";

// Ends idle agent sessions and deletes the ones that never wrote. Stateless:
// every run re-queries by timestamp, so a missed cron slot or worker downtime
// is caught up by the next run (and by the run on worker boot).
export async function handleAgentSessionSweep(
  _jobs: Job<Record<string, never>>[]
) {
  const stats = await sweepAgentSessions();
  console.log("[agent-session-sweep] done", stats);
}
