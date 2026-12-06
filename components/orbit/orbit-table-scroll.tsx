"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

interface ScrollMeasure {
  clientWidth: number;
  scrollLeft: number;
  scrollWidth: number;
}

export interface ScrollState {
  /** Scrolled to the right edge, so nothing more is hidden. */
  atEnd: boolean;
  /** The content is wider than the box. */
  overflows: boolean;
}

/** One pixel of slack for sub-pixel layout, in both directions. */
const SLACK = 1;

export function measureScroll({
  clientWidth,
  scrollLeft,
  scrollWidth,
}: ScrollMeasure): ScrollState {
  return {
    overflows: scrollWidth - clientWidth > SLACK,
    atEnd: scrollWidth - (scrollLeft + clientWidth) <= SLACK,
  };
}

// The Table primitive owns the scrolling box; this wrapper finds it by slot.
const BOX = '[data-slot="table-container"]';

/**
 * Wraps a `Table` that can be wider than its card. While columns are hidden
 * it shows a note and a fade on the right edge, and makes the scroll box a
 * keyboard stop with a visible ring, so the hidden columns can be found and
 * reached on a phone or a narrow window.
 */
export function OrbitTableScroll({
  children,
  label,
}: {
  children: ReactNode;
  /** Names the scrollable region for screen readers, for example "Audit log entries". */
  label: string;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<ScrollState>({
    atEnd: true,
    overflows: false,
  });

  useEffect(() => {
    const box = wrapperRef.current?.querySelector<HTMLElement>(BOX);
    if (!box) {
      return;
    }
    const target = box;

    function measure() {
      const next = measureScroll(target);
      setState((prev) =>
        prev.atEnd === next.atEnd && prev.overflows === next.overflows
          ? prev
          : next
      );
    }

    measure();
    target.addEventListener("scroll", measure, { passive: true });
    // Rows load after mount, and the window can be resized: watch the box and
    // the table inside it.
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    if (target.firstElementChild) {
      observer.observe(target.firstElementChild);
    }
    return () => {
      target.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const box = wrapperRef.current?.querySelector<HTMLElement>(BOX);
    if (!box) {
      return;
    }
    // A scrollable box must be reachable by keyboard (arrow keys scroll it).
    if (state.overflows) {
      box.tabIndex = 0;
      box.setAttribute("role", "region");
      box.setAttribute("aria-label", label);
    } else {
      box.removeAttribute("tabindex");
      box.removeAttribute("role");
      box.removeAttribute("aria-label");
    }
  }, [state.overflows, label]);

  return (
    <div>
      {/* Above the table: a long table pushes a note below it out of sight. */}
      {state.overflows ? (
        <p className="border-base-300 border-b px-4 py-2 text-base-content/60 text-xs">
          This table is wider than the screen. Scroll sideways to see every
          column.
        </p>
      ) : null}
      <div
        className="relative [&_[data-slot=table-container]:focus-visible]:outline-none [&_[data-slot=table-container]:focus-visible]:ring-2 [&_[data-slot=table-container]:focus-visible]:ring-base-content [&_[data-slot=table-container]:focus-visible]:ring-inset"
        ref={wrapperRef}
      >
        {children}
        {state.overflows && !state.atEnd ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-linear-to-l from-elevated to-transparent"
          />
        ) : null}
      </div>
    </div>
  );
}
