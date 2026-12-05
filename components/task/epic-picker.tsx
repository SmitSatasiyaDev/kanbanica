"use client";

import { CaretDownIcon, CheckIcon } from "@phosphor-icons/react";
import * as React from "react";
import { searchEpicsAction } from "@/app/actions/epic";
import { EpicChip } from "@/components/task/epic-chip";
import { TaskTypeIcon } from "@/components/task/task-type-badge";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxOption,
  ComboboxOptions,
} from "@/components/ui/combobox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { EpicRef } from "@/lib/epics";
import { cn } from "@/lib/utils";

// The "No epic" row is one more option, told apart from a real epic by this.
const NO_EPIC = "no-epic" as const;
type Choice = EpicRef | typeof NO_EPIC;

const SEARCH_DELAY_MS = 200;
const MIN_QUERY_LENGTH = 2;

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/**
 * Picks the epic a card belongs to. A popover with a search field, the live
 * epics the person can open, and a "No epic" row. `onChange` gets the new epic
 * or `null`; the caller saves it and shows any error. Read-only (`disabled`)
 * it shows the epic as a link, or "No epic".
 */
export function EpicPicker({
  workspaceId,
  value,
  onChange,
  disabled = false,
  className,
}: {
  workspaceId: string;
  value: EpicRef | null;
  onChange: (epic: EpicRef | null) => void | Promise<void>;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  if (disabled) {
    return value ? (
      <EpicChip
        className="min-h-7 text-xs"
        epic={value}
        href={`/${workspaceId}/task/${value.id}`}
      />
    ) : (
      <span className="inline-flex min-h-7 items-center text-xs text-base-content/60">
        No epic
      </span>
    );
  }

  async function choose(choice: Choice) {
    if (busy) {
      return;
    }
    const next = choice === NO_EPIC ? null : choice;
    // Picking what is already set closes the list and changes nothing.
    if ((next?.id ?? null) === (value?.id ?? null)) {
      setOpen(false);
      return;
    }
    setBusy(true);
    try {
      await onChange(next);
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-label={
            value ? `Epic: #${value.seqNumber} ${value.title}` : "Epic: No epic"
          }
          className={cn(
            "select flex h-11 w-auto max-w-full items-center justify-between gap-1.5 rounded-md border border-base-content/50 bg-none bg-transparent px-2 py-0 text-xs outline-none transition-[color,border-color,box-shadow] focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100 sm:h-7",
            className
          )}
          type="button"
        >
          {value ? (
            <span className="flex min-w-0 items-center gap-1.5">
              <TaskTypeIcon type="epic" />
              <span className="shrink-0 font-mono text-base-content/60">
                #{value.seqNumber}
              </span>
              <span className="truncate">{value.title}</span>
            </span>
          ) : (
            <span className="text-base-content/60">No epic</span>
          )}
          <CaretDownIcon
            aria-hidden="true"
            className="pointer-events-none size-3.5 shrink-0 text-base-content/60"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[calc(100vw-1rem)] p-0"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <EpicPickerList
          busy={busy}
          onChoose={(choice) => void choose(choice)}
          selectedId={value?.id ?? null}
          workspaceId={workspaceId}
        />
      </PopoverContent>
    </Popover>
  );
}

function EpicPickerList({
  workspaceId,
  selectedId,
  busy,
  onChoose,
}: {
  workspaceId: string;
  selectedId: string | null;
  busy: boolean;
  onChoose: (choice: Choice) => void;
}) {
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<EpicRef[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  // Bumped by "Try again" to run the search once more.
  const [attempt, setAttempt] = React.useState(0);
  const debouncedQuery = useDebouncedValue(query, SEARCH_DELAY_MS);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` only re-runs the search
  React.useEffect(() => {
    let active = true;
    searchEpicsAction(workspaceId, debouncedQuery.trim())
      .then((res) => {
        if (!active) {
          return;
        }
        if ("error" in res) {
          setFailed(true);
          return;
        }
        setFailed(false);
        setResults(res.epics);
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [debouncedQuery, workspaceId, attempt]);

  const searching = query.trim().length >= MIN_QUERY_LENGTH;
  const listed = results ?? [];

  return (
    <Combobox<Choice | null>
      className="border-0"
      immediate
      onChange={(choice) => {
        if (choice) {
          onChoose(choice);
        }
      }}
      value={null}
    >
      <ComboboxInput
        aria-label="Search epics"
        autoFocus
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search epics (#12 or title)…"
        value={query}
      />
      <ComboboxOptions className="max-h-64" static>
        {!searching && (
          <ComboboxOption
            className={cn(
              "mx-1.5 mt-1.5 text-base-content/80",
              busy && "pointer-events-none opacity-50"
            )}
            value={NO_EPIC}
          >
            <span className="flex-1 truncate">
              {selectedId === null ? "No epic" : "Remove from epic"}
            </span>
            {selectedId === null && (
              <CheckIcon
                aria-label="Selected"
                className="size-3.5 text-base-content"
                role="img"
              />
            )}
          </ComboboxOption>
        )}
        {failed ? (
          <ComboboxEmpty className="flex flex-col items-center gap-2 px-3 text-xs text-base-content/60">
            Couldn't load epics.
            <Button
              className="h-9 sm:h-7"
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
              size="xs"
              variant="outline"
            >
              Try again
            </Button>
          </ComboboxEmpty>
        ) : null}
        {!failed && results === null && (
          <ComboboxEmpty className="px-3 text-xs text-base-content/60">
            Loading epics…
          </ComboboxEmpty>
        )}
        {!failed && results !== null && listed.length === 0 && (
          <ComboboxEmpty className="px-3 text-xs text-base-content/60">
            {debouncedQuery.trim()
              ? "No epics match. Check the number or title."
              : "No epics yet. Set a task's type to Epic to start one."}
          </ComboboxEmpty>
        )}
        {!failed && listed.length > 0 && (
          <ComboboxGroup heading={searching ? "Search results" : "Epics"}>
            {listed.map((epic) => (
              <ComboboxOption
                className={cn(busy && "pointer-events-none opacity-50")}
                key={epic.id}
                value={epic}
              >
                <span className="shrink-0 font-mono text-xs text-base-content/60">
                  #{epic.seqNumber}
                </span>
                <span className="flex-1 truncate">{epic.title}</span>
                {epic.id === selectedId && (
                  <CheckIcon
                    aria-label="Selected"
                    className="size-3.5 text-base-content"
                    role="img"
                  />
                )}
              </ComboboxOption>
            ))}
          </ComboboxGroup>
        )}
      </ComboboxOptions>
    </Combobox>
  );
}
