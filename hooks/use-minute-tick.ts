"use client";

import * as React from "react";

const TICK_MS = 60_000;

// One interval for the whole page, however many chips or blocks listen: it
// starts with the first subscriber and stops with the last. The value is the
// current time rounded down to the minute.
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let current = minuteOf(Date.now());

function minuteOf(ms: number): number {
  return Math.floor(ms / TICK_MS) * TICK_MS;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    current = minuteOf(Date.now());
    timer = setInterval(() => {
      current = minuteOf(Date.now());
      for (const l of listeners) {
        l();
      }
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

// With nobody listening the stored value goes stale, so read the clock.
const getSnapshot = () => (timer === null ? minuteOf(Date.now()) : current);

// The server's clock when it rendered the page. The server render and the
// hydrating client render both read this instead of their own clock, so a
// claim at the 30-minute edge cannot print differently on the two sides. After
// hydration the live clock takes over.
const ServerNowContext = React.createContext<number | null>(null);

export function ServerNowProvider({
  nowMs,
  children,
}: {
  nowMs: number;
  children: React.ReactNode;
}) {
  return React.createElement(
    ServerNowContext.Provider,
    { value: nowMs },
    children
  );
}

/** The current time in ms, re-rendering the caller once a minute. */
export function useMinuteTick(): number {
  const serverNow = React.useContext(ServerNowContext);
  const getServerSnapshot = React.useCallback(
    () => minuteOf(serverNow ?? Date.now()),
    [serverNow]
  );
  return React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
