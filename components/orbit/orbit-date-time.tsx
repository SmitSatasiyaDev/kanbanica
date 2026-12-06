"use client";

import { useSyncExternalStore } from "react";

type Props = {
  value: Date | string | null | undefined;
  // "datetime" shows date and time, "date" the date only.
  variant?: "datetime" | "date";
  // Shown when `value` is empty.
  fallback?: string;
};

function format(date: Date, variant: "datetime" | "date", timeZone?: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    ...(variant === "datetime" ? { timeStyle: "short" } : {}),
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

const subscribe = () => () => {};

// Storage is UTC. The server has no idea of the viewer's zone, so the first
// (server and hydration) render is UTC; once mounted in the browser it
// switches to the viewer's own zone. The tooltip always holds the UTC instant.
export function OrbitDateTime({
  value,
  variant = "datetime",
  fallback,
}: Props) {
  const date = value ? new Date(value) : null;
  const valid = date !== null && !Number.isNaN(date.getTime());

  const text = useSyncExternalStore(
    subscribe,
    () => (valid ? format(date, variant) : ""),
    () => (valid ? format(date, variant, "UTC") : "")
  );

  if (!valid) {
    return <span className="text-base-content/60">{fallback ?? "Never"}</span>;
  }

  return (
    <time dateTime={date.toISOString()} title={date.toISOString()}>
      {text}
    </time>
  );
}
