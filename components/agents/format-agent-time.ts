import { formatDistance } from "date-fns";

const DAY_MS = 86_400_000;

export interface AgentTime {
  /** Relative inside the last 24 hours, a date and time after that. */
  text: string;
  /** Full date and time in the viewer's time zone, for the hover title. */
  title: string;
}

// Times come from the server in UTC. They are shown in the viewer's time zone,
// and relative to the server's clock (`now`) so the server render and the
// hydrated page print the same text.
export function formatAgentTime(
  iso: string,
  now: Date,
  timeZone: string
): AgentTime {
  const date = new Date(iso);
  const title = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(date);

  if (Math.abs(now.getTime() - date.getTime()) < DAY_MS) {
    return { text: formatDistance(date, now, { addSuffix: true }), title };
  }

  const text = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(date);
  return { text, title };
}

// "12 minutes", "about 4 hours": how long a claim has run, for "working for <duration>".
export function formatWorkingFor(sinceIso: string, now: Date): string {
  return formatDistance(new Date(sinceIso), now);
}
