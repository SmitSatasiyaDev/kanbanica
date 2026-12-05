"use client";

import * as React from "react";

const TICK_MS = 60_000;

// One interval for the whole page, however many chips or blocks listen: it
// starts with the first subscriber and stops with the last. The value is the
// current time rounded down to the minute, so the server render and the first
// client render agree.
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let current = minuteNow();

function minuteNow(): number {
  return Math.floor(Date.now() / TICK_MS) * TICK_MS;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    current = minuteNow();
    timer = setInterval(() => {
      current = minuteNow();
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
const getSnapshot = () => (timer === null ? minuteNow() : current);
const getServerSnapshot = () => minuteNow();

/** The current time in ms, re-rendering the caller once a minute. */
export function useMinuteTick(): number {
  return React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
