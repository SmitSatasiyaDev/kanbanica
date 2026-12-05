"use client";

import type { Icon as PhosphorIcon } from "@phosphor-icons/react";
import {
  GitBranchIcon,
  GitCommitIcon,
  GitPullRequestIcon,
  LinkIcon,
  LinkSimpleIcon,
  PlusIcon,
  XIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import * as React from "react";
import { toast } from "sonner";
import { searchTasksForDependency } from "@/app/actions/task-dependency";
import {
  addExternalLinkAction,
  addTaskLinkAction,
  removeExternalLinkAction,
  removeTaskLinkAction,
  updateExternalLinkAction,
} from "@/app/actions/task-link";
import {
  PR_STATE_ICON,
  PR_STATE_LABELS,
} from "@/components/task/task-link-indicators";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxOption,
  ComboboxOptions,
} from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type {
  ExternalLinkView,
  TaskLinkRef,
  TaskLinksView,
} from "@/lib/services/task-link-service";
import type { ExternalLinkKind, PrState, TaskLinkKind } from "@/lib/task-links";
import { PR_STATES, parseExternalUrl } from "@/lib/task-links";
import {
  countTaskLinks,
  hasLinksToShow,
  isHttpUrl,
  linkEnds,
  type TaskLinkGroup,
} from "@/lib/task-links-ui";
import { toastWithUndo } from "@/lib/undo-toast";
import { cn } from "@/lib/utils";

// Keyboard focus on the plain buttons and links in this section: a ring that
// only shows for the keyboard, with enough contrast on dark and light.
const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100";

const FALLBACK_STATUS_COLOR = "#6B7280";

const EXTERNAL_KIND_LABELS: Record<ExternalLinkKind, string> = {
  pull_request: "Pull request",
  branch: "Branch",
  commit: "Commit",
  url: "Link",
};

const EXTERNAL_KIND_ICONS: Record<ExternalLinkKind, PhosphorIcon> = {
  pull_request: GitPullRequestIcon,
  branch: GitBranchIcon,
  commit: GitCommitIcon,
  url: LinkIcon,
};

// The outline of a pull request's state pill, from the theme tokens so it
// follows light and dark. The state's hue comes from PR_STATE_ICON (the one
// place the state colors are set) and shows on the dot and the icon; the
// pill's own text is the text color, which reads at 4.5:1 on both themes.
const PR_STATE_BORDER: Record<PrState, string> = {
  open: "border-success/50",
  draft: "border-base-300",
  merged: "border-info/50",
  closed: "border-error/50",
};

function PrStateDot({ state }: { state: PrState }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 shrink-0 rounded-full bg-current",
        PR_STATE_ICON[state]
      )}
    />
  );
}

const URL_KIND_OPTIONS: {
  value: "detect" | ExternalLinkKind;
  label: string;
}[] = [
  { value: "detect", label: "Detect" },
  { value: "pull_request", label: "Pull request" },
  { value: "branch", label: "Branch" },
  { value: "commit", label: "Commit" },
  { value: "url", label: "Link" },
];

function isPrState(value: string): value is PrState {
  return (PR_STATES as readonly string[]).includes(value);
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function TaskLinks({
  workspaceId,
  spaceId,
  taskId,
  links,
  externalLinks,
  canEdit,
  onChanged,
  hideHeader = false,
}: {
  workspaceId: string;
  spaceId: string;
  taskId: string;
  links: TaskLinksView;
  externalLinks: ExternalLinkView[];
  canEdit: boolean;
  onChanged: () => void;
  /** Hide the built-in "Links" heading (when a parent section supplies it). */
  hideHeader?: boolean;
}) {
  // A state picked in a row shows at once. It is kept with the state it
  // replaced, so it stops applying as soon as a reload brings a different one.
  const [pendingStates, setPendingStates] = React.useState<
    Record<string, { from: PrState | null; to: PrState }>
  >({});

  if (!hasLinksToShow(links, externalLinks, canEdit)) {
    return null;
  }

  const hasItems = countTaskLinks(links, externalLinks) > 0;

  // A "Duplicates" row is owned by the other task (it is the duplicate), so
  // that row is removed and re-added from the other task's side (`linkEnds`).
  async function removeTaskRow(group: TaskLinkGroup, row: TaskLinkRef) {
    const { source, target, kind } = linkEnds(group, taskId, row.taskId);
    const res = await removeTaskLinkAction(source, target, kind);
    if ("error" in res) {
      toast.error(res.error);
      return;
    }
    onChanged();
    toastWithUndo("Link removed", async () => {
      const back = await addTaskLinkAction(source, target, kind);
      if ("error" in back) {
        toast.error(back.error);
        return;
      }
      onChanged();
    });
  }

  async function removeExternalRow(link: ExternalLinkView) {
    const res = await removeExternalLinkAction(taskId, link.id);
    if ("error" in res) {
      toast.error(res.error);
      return;
    }
    onChanged();
    toastWithUndo("Link removed", async () => {
      const back = await addExternalLinkAction(taskId, {
        url: link.url,
        kind: link.kind,
        title: link.title ?? undefined,
        state:
          link.kind === "pull_request" ? (link.state ?? undefined) : undefined,
      });
      if ("error" in back) {
        toast.error(back.error);
        return;
      }
      onChanged();
    });
  }

  function shownState(link: ExternalLinkView): PrState | null {
    const pending = pendingStates[link.id];
    return pending && pending.from === link.state ? pending.to : link.state;
  }

  async function changeState(link: ExternalLinkView, state: PrState) {
    setPendingStates((prev) => ({
      ...prev,
      [link.id]: { from: link.state, to: state },
    }));
    const res = await updateExternalLinkAction(link.id, { state });
    if ("error" in res) {
      setPendingStates((prev) => {
        const { [link.id]: _dropped, ...rest } = prev;
        return rest;
      });
      toast.error(res.error);
      return;
    }
    onChanged();
  }

  return (
    <div>
      {!hideHeader && (
        <div className="mb-2 flex items-center gap-2">
          <LinkSimpleIcon className="size-4 text-base-content/60" />
          <h3 className="text-sm font-semibold">Links</h3>
        </div>
      )}

      {hasItems ? (
        <div className="space-y-4">
          {links.relatesTo.length > 0 && (
            <TaskGroupList
              canEdit={canEdit}
              onRemove={(row) => removeTaskRow("related", row)}
              rows={links.relatesTo}
              title="Related"
              workspaceId={workspaceId}
            />
          )}
          {links.duplicateOf && (
            <TaskGroupList
              canEdit={canEdit}
              onRemove={(row) => removeTaskRow("duplicateOf", row)}
              rows={[links.duplicateOf]}
              title="Duplicate of"
              workspaceId={workspaceId}
            />
          )}
          {links.duplicates.length > 0 && (
            <TaskGroupList
              canEdit={canEdit}
              onRemove={(row) => removeTaskRow("duplicates", row)}
              rows={links.duplicates}
              title="Duplicates"
              workspaceId={workspaceId}
            />
          )}
          {externalLinks.length > 0 && (
            <div>
              <GroupTitle>Pull requests and links</GroupTitle>
              <ul className="space-y-1">
                {externalLinks.map((link) => (
                  <ExternalLinkRow
                    canEdit={canEdit}
                    key={link.id}
                    link={link}
                    onChangeState={(state) => changeState(link, state)}
                    onRemove={() => removeExternalRow(link)}
                    state={shownState(link)}
                  />
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        canEdit &&
        links.hiddenLinkCount === 0 && (
          <p className="text-xs text-base-content/60">No links yet.</p>
        )
      )}

      {links.hiddenLinkCount > 0 && (
        <p
          className={cn("text-xs text-base-content/60", hasItems && "mt-2")}
        >{`+${links.hiddenLinkCount} in projects you can't open`}</p>
      )}

      {canEdit && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
          <AddTaskLinkPopover
            canMarkDuplicate={links.duplicateOf === null}
            existingTaskIds={[
              ...links.relatesTo.map((r) => r.taskId),
              ...links.duplicates.map((r) => r.taskId),
              ...(links.duplicateOf ? [links.duplicateOf.taskId] : []),
            ]}
            onChanged={onChanged}
            spaceId={spaceId}
            taskId={taskId}
            workspaceId={workspaceId}
          />
          <AddUrlPopover onChanged={onChanged} taskId={taskId} />
        </div>
      )}
    </div>
  );
}

function GroupTitle({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1.5 text-xs font-medium text-base-content/60">
      {children}
    </p>
  );
}

const ADD_TRIGGER_CLASS = cn(
  "-ml-1.5 flex min-h-9 items-center gap-1.5 rounded-md px-1.5 py-1.5 text-xs text-base-content/60 transition-colors hover:text-base-content sm:min-h-0",
  FOCUS_RING
);

function TaskGroupList({
  title,
  rows,
  canEdit,
  workspaceId,
  onRemove,
}: {
  title: string;
  rows: TaskLinkRef[];
  canEdit: boolean;
  workspaceId: string;
  onRemove: (row: TaskLinkRef) => void;
}) {
  return (
    <div>
      <GroupTitle>{title}</GroupTitle>
      <ul className="space-y-1">
        {rows.map((row) => (
          <li
            className="flex items-center gap-2 rounded-md border px-2.5 py-1.5"
            key={row.taskId}
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
              <Link
                className={cn(
                  "flex min-w-0 flex-1 basis-40 items-baseline gap-2 rounded-sm hover:underline",
                  FOCUS_RING
                )}
                href={`/${workspaceId}/task/${row.taskId}`}
              >
                <span className="shrink-0 font-mono text-xs text-base-content/60">
                  #{row.seqNumber}
                </span>
                <span className="truncate text-sm">{row.title}</span>
              </Link>
              <span className="flex min-w-0 shrink-0 items-center gap-2">
                <StatusPill status={row.status} />
                <span className="max-w-40 truncate text-2xs text-base-content/60">
                  {row.projectName}
                </span>
              </span>
            </div>
            {canEdit && (
              <RemoveButton
                label={`Remove link to #${row.seqNumber} ${row.title}`}
                onClick={() => onRemove(row)}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StatusPill({ status }: { status: TaskLinkRef["status"] }) {
  if (!status) {
    return null;
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-base-300 px-2 py-0.5 text-2xs text-base-content/80">
      <span
        aria-hidden="true"
        className="size-1.5 rounded-full"
        style={{ backgroundColor: status.color || FALLBACK_STATUS_COLOR }}
      />
      {status.name}
    </span>
  );
}

function RemoveButton({
  onClick,
  label,
}: {
  onClick: () => void;
  /** The accessible name: which row this removes. */
  label: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          className="size-9 shrink-0 text-base-content/60 hover:text-error sm:size-7 focus-visible:border-transparent focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100"
          onClick={onClick}
          size="icon-xs"
          variant="ghost"
        >
          <XIcon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Remove link</TooltipContent>
    </Tooltip>
  );
}

function ExternalLinkRow({
  link,
  canEdit,
  state,
  onChangeState,
  onRemove,
}: {
  link: ExternalLinkView;
  canEdit: boolean;
  state: PrState | null;
  onChangeState: (state: PrState) => void;
  onRemove: () => void;
}) {
  const KindIcon = EXTERNAL_KIND_ICONS[link.kind];
  const isPullRequest = link.kind === "pull_request";
  const kindLabel = EXTERNAL_KIND_LABELS[link.kind];
  return (
    <li className="flex items-center gap-2 rounded-md border px-2.5 py-1.5">
      <Tooltip>
        <TooltipTrigger asChild>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the icon is the only place the kind shows, so it takes focus to open its tooltip for keyboard and touch */}
          <span
            aria-label={kindLabel}
            className={cn("inline-flex shrink-0 items-center", FOCUS_RING)}
            role="img"
            tabIndex={0}
          >
            <KindIcon
              aria-hidden="true"
              className={cn(
                "size-4",
                isPullRequest && state
                  ? PR_STATE_ICON[state]
                  : "text-base-content/60"
              )}
            />
          </span>
        </TooltipTrigger>
        <TooltipContent>{kindLabel}</TooltipContent>
      </Tooltip>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Only an http(s) address becomes a link; anything else (the server
            refuses it, but a stored row may predate that) is plain text. */}
        {isHttpUrl(link.url) ? (
          <a
            className={cn(
              "min-w-0 truncate rounded-sm text-sm hover:underline",
              FOCUS_RING
            )}
            href={link.url}
            rel="noopener noreferrer"
            target="_blank"
          >
            {link.title ?? link.label}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : (
          <span className="min-w-0 truncate text-sm">
            {link.title ?? link.label}
          </span>
        )}
        {link.title && (
          <span className="truncate font-mono text-2xs text-base-content/60">
            {link.label}
          </span>
        )}
      </div>
      {isPullRequest &&
        state &&
        (canEdit ? (
          <PrStateSelect
            label={`Pull request state for ${link.label}`}
            onChange={onChangeState}
            value={state}
          />
        ) : (
          <Badge
            className={cn(
              "gap-1.5 rounded-full border px-2 py-0.5 text-2xs font-medium text-base-content",
              PR_STATE_BORDER[state]
            )}
            variant="outline"
          >
            <PrStateDot state={state} />
            {PR_STATE_LABELS[state]}
          </Badge>
        ))}
      {isPullRequest && !state && canEdit && (
        <PrStateSelect
          label={`Pull request state for ${link.label}`}
          onChange={onChangeState}
          value={undefined}
        />
      )}
      {canEdit && (
        <RemoveButton
          label={`Remove link to ${link.title ?? link.label}`}
          onClick={onRemove}
        />
      )}
    </li>
  );
}

function PrStateSelect({
  value,
  onChange,
  id,
  label,
  triggerClassName,
}: {
  value: PrState | undefined;
  onChange: (state: PrState) => void;
  id?: string;
  /** The accessible name when the select has no visible label (a row). */
  label?: string;
  triggerClassName?: string;
}) {
  return (
    <Select
      onValueChange={(next) => {
        if (isPrState(next)) {
          onChange(next);
        }
      }}
      value={value}
    >
      {/* The trigger's own `data-[size=default]:h-10` beats a plain `h-*`, so
          the height is set on the same variant: 36px to tap on a phone, 24px
          from `sm` up. */}
      <SelectTrigger
        aria-label={id ? undefined : (label ?? "Pull request state")}
        className={cn(
          "w-auto shrink-0 gap-1.5 px-2 py-0 text-2xs data-[size=default]:h-9 sm:data-[size=default]:h-6",
          triggerClassName
        )}
        id={id}
      >
        <SelectValue placeholder="State" />
      </SelectTrigger>
      <SelectContent align="end" position="popper" sideOffset={4}>
        {PR_STATES.map((s) => (
          <SelectItem key={s} value={s}>
            <span className="flex items-center gap-1.5">
              <PrStateDot state={s} />
              {PR_STATE_LABELS[s]}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

type SearchResult = {
  id: string;
  title: string;
  seqNumber: number;
};

function AddTaskLinkPopover({
  workspaceId,
  spaceId,
  taskId,
  existingTaskIds,
  canMarkDuplicate,
  onChanged,
}: {
  workspaceId: string;
  spaceId: string;
  taskId: string;
  existingTaskIds: string[];
  canMarkDuplicate: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button className={ADD_TRIGGER_CLASS} type="button">
          <PlusIcon className="size-3.5" />
          Link a task
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[calc(100vw-1rem)] space-y-3 p-3"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <AddTaskLinkForm
          canMarkDuplicate={canMarkDuplicate}
          existingTaskIds={existingTaskIds}
          onChanged={onChanged}
          onDone={() => setOpen(false)}
          spaceId={spaceId}
          taskId={taskId}
          workspaceId={workspaceId}
        />
      </PopoverContent>
    </Popover>
  );
}

function AddTaskLinkForm({
  workspaceId,
  spaceId,
  taskId,
  existingTaskIds,
  canMarkDuplicate,
  onChanged,
  onDone,
}: {
  workspaceId: string;
  spaceId: string;
  taskId: string;
  existingTaskIds: string[];
  canMarkDuplicate: boolean;
  onChanged: () => void;
  onDone: () => void;
}) {
  const [kind, setKind] = React.useState<TaskLinkKind>("relates_to");
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<SearchResult[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const debouncedQuery = useDebouncedValue(query, 200);
  const kindId = React.useId();

  // Tasks already linked are never offered again. The search leaves them out
  // in SQL, before its limit, so ten linked matches can't empty the list.
  // Keyed on the ids' content, not the array: the parent builds a new array on
  // every render, and a new identity would run the search again.
  const existingKey = existingTaskIds.join(",");
  const excluded = React.useMemo(
    () => existingKey.split(",").filter(Boolean),
    [existingKey]
  );

  React.useEffect(() => {
    let active = true;
    searchTasksForDependency(
      workspaceId,
      spaceId,
      debouncedQuery,
      taskId,
      excluded
    ).then((res) => {
      if (active && "tasks" in res) {
        setResults(res.tasks ?? []);
      }
    });
    return () => {
      active = false;
    };
  }, [debouncedQuery, workspaceId, spaceId, taskId, excluded]);

  async function pick(result: SearchResult) {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    const res = await addTaskLinkAction(taskId, result.id, kind);
    setSubmitting(false);
    if ("error" in res) {
      toast.error(res.error);
      return;
    }
    onDone();
    onChanged();
  }

  return (
    <>
      <div className="space-y-1.5">
        <Label
          className="text-xs font-medium normal-case tracking-normal text-base-content/60"
          htmlFor={kindId}
        >
          Link type
        </Label>
        <Select
          onValueChange={(next) => setKind(next as TaskLinkKind)}
          value={kind}
        >
          <SelectTrigger className="w-full" id={kindId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start" position="popper" sideOffset={4}>
            <SelectItem value="relates_to">Relates to</SelectItem>
            <SelectItem disabled={!canMarkDuplicate} value="duplicate_of">
              Duplicate of
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <Combobox<SearchResult | null>
        immediate
        onChange={(result) => {
          if (result) {
            pick(result);
          }
        }}
        value={null}
      >
        <ComboboxInput
          aria-label="Search tasks"
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search tasks (#42 or title)…"
          value={query}
        />
        <ComboboxOptions className="max-h-56" static>
          {results.length === 0 && (
            <ComboboxEmpty>
              {query.trim().length >= 2
                ? "No matching tasks."
                : "No recent tasks."}
            </ComboboxEmpty>
          )}
          {results.length > 0 && (
            <ComboboxGroup
              heading={
                query.trim().length < 2 ? "Recent tasks" : "Search results"
              }
            >
              {results.map((r) => (
                <ComboboxOption key={r.id} value={r}>
                  <span className="shrink-0 font-mono text-xs text-base-content/60">
                    #{r.seqNumber}
                  </span>
                  <span className="truncate">{r.title}</span>
                </ComboboxOption>
              ))}
            </ComboboxGroup>
          )}
        </ComboboxOptions>
      </Combobox>
    </>
  );
}

function AddUrlPopover({
  taskId,
  onChanged,
}: {
  taskId: string;
  onChanged: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button className={ADD_TRIGGER_CLASS} type="button">
          <PlusIcon className="size-3.5" />
          Add URL
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[calc(100vw-1rem)] p-3"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <AddUrlForm
          onChanged={onChanged}
          onDone={() => setOpen(false)}
          taskId={taskId}
        />
      </PopoverContent>
    </Popover>
  );
}

function AddUrlForm({
  taskId,
  onChanged,
  onDone,
}: {
  taskId: string;
  onChanged: () => void;
  onDone: () => void;
}) {
  const [url, setUrl] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [kind, setKind] = React.useState<"detect" | ExternalLinkKind>("detect");
  const [state, setState] = React.useState<PrState>("open");
  const [submitting, setSubmitting] = React.useState(false);
  const urlId = React.useId();
  const titleId = React.useId();
  const kindId = React.useId();
  const stateId = React.useId();

  const trimmedUrl = url.trim();
  // The state only applies to a pull request, whether it was picked or found
  // from the address.
  const effectiveKind: ExternalLinkKind | null =
    kind === "detect" ? (parseExternalUrl(trimmedUrl)?.kind ?? null) : kind;
  const isPullRequest = effectiveKind === "pull_request";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting || trimmedUrl.length === 0) {
      return;
    }
    setSubmitting(true);
    const res = await addExternalLinkAction(taskId, {
      url: trimmedUrl,
      kind: kind === "detect" ? undefined : kind,
      title: title.trim() || undefined,
      state: isPullRequest ? state : undefined,
    });
    setSubmitting(false);
    if ("error" in res) {
      toast.error(res.error);
      return;
    }
    onDone();
    onChanged();
  }

  const fieldLabel =
    "text-xs font-medium normal-case tracking-normal text-base-content/60";

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="space-y-1.5">
        <Label className={fieldLabel} htmlFor={urlId}>
          URL
        </Label>
        <Input
          autoCapitalize="off"
          autoComplete="off"
          autoFocus
          id={urlId}
          inputMode="url"
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://github.com/owner/repo/pull/12"
          spellCheck={false}
          value={url}
        />
      </div>
      <div className="space-y-1.5">
        <Label className={fieldLabel} htmlFor={titleId}>
          Title (optional)
        </Label>
        <Input
          id={titleId}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          value={title}
        />
      </div>
      <div className="space-y-1.5">
        <Label className={fieldLabel} htmlFor={kindId}>
          Type
        </Label>
        <Select
          onValueChange={(next) => setKind(next as "detect" | ExternalLinkKind)}
          value={kind}
        >
          <SelectTrigger className="w-full" id={kindId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start" position="popper" sideOffset={4}>
            {URL_KIND_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {isPullRequest && (
        <div className="space-y-1.5">
          <Label className={fieldLabel} htmlFor={stateId}>
            State
          </Label>
          <PrStateSelect
            id={stateId}
            onChange={setState}
            triggerClassName="w-full text-sm data-[size=default]:h-10 sm:data-[size=default]:h-10"
            value={state}
          />
        </div>
      )}
      <div className="flex justify-end">
        <Button
          disabled={submitting || trimmedUrl.length === 0}
          size="sm"
          type="submit"
        >
          Add URL
        </Button>
      </div>
    </form>
  );
}
