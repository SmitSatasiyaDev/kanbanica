// Display helpers shared by the Orbit overview, analytics and audit log.
// Stored times are UTC instants; these only choose how a person reads them.

const countFormat = new Intl.NumberFormat("en");

/** `1,204,331`. Zero stays `0`. */
export function formatCount(value: number): string {
  return countFormat.format(value);
}

/**
 * A moment as "Dec 6, 2026, 11:30 PM UTC" in the given IANA time zone, with
 * the zone named so a reader never has to guess it.
 */
export function formatInstant(value: Date | string, timeZone: string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(date);
}

/**
 * A calendar day as "Dec 6, 2026". The day is already decided by the
 * database, so it is never shifted into another time zone.
 */
export function formatDay(value: string | Date): string {
  const day = typeof value === "string" ? value.slice(0, 10) : isoDay(value);
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Cuts a long id in the middle so both ends stay readable. */
export function shortId(id: string): string {
  return id.length > 13 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;
}
