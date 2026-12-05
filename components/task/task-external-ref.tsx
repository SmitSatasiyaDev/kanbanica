"use client";

import {
  CheckIcon,
  CopyIcon,
  PencilSimpleIcon,
  PlusIcon,
  XIcon,
} from "@phosphor-icons/react";
import * as React from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  REF_INVALID_TEXT,
  refErrorText,
  resolveRefDraft,
} from "@/lib/external-ref-ui";
import { toastWithUndo } from "@/lib/undo-toast";
import { cn } from "@/lib/utils";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100";

const iconButton = cn(
  "flex size-9 shrink-0 items-center justify-center rounded-md text-base-content/60 transition-colors hover:bg-base-200 hover:text-base-content disabled:pointer-events-none disabled:opacity-50 sm:size-7",
  FOCUS_RING
);

function IconAction({
  label,
  onClick,
  disabled,
  children,
  buttonRef,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={label}
          className={iconButton}
          disabled={disabled}
          onClick={onClick}
          ref={buttonRef}
          type="button"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A task's external ref on the detail view: the caller's own stable key, with
 * copy, and (for people who can edit) edit and clear. A task without a ref
 * shows nothing to a viewer, and an "Add ref" button to an editor.
 *
 * `layout="inline"` carries its own "Ref" label (under a title). `layout="row"`
 * is for a properties row, where the row supplies the label.
 *
 * An empty draft saved is Clear. Clearing shows an undo toast. Escape cancels
 * the edit from anywhere inside the editor.
 */
export function TaskExternalRef({
  value,
  canEdit,
  onSave,
  className,
  layout = "inline",
}: {
  value: string | null;
  canEdit: boolean;
  onSave: (next: string | null) => Promise<{ error?: string }>;
  className?: string;
  layout?: "inline" | "row";
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const editButtonRef = React.useRef<HTMLButtonElement>(null);
  const addButtonRef = React.useRef<HTMLButtonElement>(null);
  const returnFocus = React.useRef(false);
  const errorId = React.useId();

  // Follow the saved value while not editing (a live refresh, another tab).
  React.useEffect(() => {
    if (!editing) {
      setDraft(value ?? "");
    }
  }, [value, editing]);

  React.useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      (editButtonRef.current ?? addButtonRef.current)?.focus();
    }
  }, [editing]);

  // After an inline error, put focus back in the field so the person can fix
  // it. The field is disabled while saving, so this waits for `saving` to end.
  React.useEffect(() => {
    if (editing && error && !saving) {
      inputRef.current?.focus();
    }
  }, [editing, error, saving]);

  const stopEdit = React.useCallback(() => {
    returnFocus.current = true;
    setError(null);
    setEditing(false);
  }, []);

  // Escape cancels the edit and stops there, wherever focus is inside the
  // editor (the field, Save, Cancel or Clear). The task panel closes on Escape
  // from a listener on the document in the capture phase, so this one sits on
  // the window, which sees the key first.
  React.useEffect(() => {
    if (!editing) {
      return;
    }
    function onKeyDown(e: KeyboardEvent) {
      if (
        e.key === "Escape" &&
        rootRef.current?.contains(document.activeElement)
      ) {
        e.stopPropagation();
        stopEdit();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editing, stopEdit]);

  function startEdit() {
    setDraft(value ?? "");
    setError(null);
    setEditing(true);
  }

  // Runs the save. The editor never stays locked: `saving` clears whatever
  // happens, and a thrown error (a dropped connection) is a toast.
  async function save(next: string | null): Promise<{ ok: boolean }> {
    setSaving(true);
    try {
      const res = await onSave(next);
      if (res.error) {
        const shown = refErrorText(res.error);
        if (shown.inline && editing) {
          setError(shown.text);
        } else {
          toast.error(shown.text);
        }
        return { ok: false };
      }
      return { ok: true };
    } catch {
      toast.error(
        "Couldn't save the ref. Check your connection and try again."
      );
      return { ok: false };
    } finally {
      setSaving(false);
    }
  }

  async function clear() {
    const previous = value;
    const result = await save(null);
    if (!result.ok) {
      return;
    }
    if (editing) {
      stopEdit();
    }
    if (previous !== null) {
      toastWithUndo("Ref cleared", async () => {
        try {
          const back = await onSave(previous);
          if (back.error) {
            toast.error(refErrorText(back.error).text);
          }
        } catch {
          toast.error("Couldn't restore the ref.");
        }
      });
    }
  }

  async function commit() {
    const outcome = resolveRefDraft(draft, value);
    if (outcome.kind === "invalid") {
      setError(REF_INVALID_TEXT);
      return;
    }
    if (outcome.kind === "unchanged") {
      stopEdit();
      return;
    }
    if (outcome.kind === "clear") {
      await clear();
      return;
    }
    const result = await save(outcome.ref);
    if (result.ok) {
      stopEdit();
    }
  }

  async function copy() {
    if (!value) {
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Copied");
    } catch {
      toast.error("Couldn't copy the ref");
    }
  }

  if (editing) {
    return (
      <div className={cn("space-y-1", className)} ref={rootRef}>
        <div className="flex items-center gap-1.5">
          {layout === "inline" && (
            <span className="shrink-0 text-xs text-base-content/60">Ref</span>
          )}
          <Input
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            aria-label="Ref"
            className="h-9 min-w-0 flex-1 font-mono text-sm sm:h-8"
            disabled={saving}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void commit();
              }
            }}
            ref={inputRef}
            value={draft}
          />
          <IconAction
            disabled={saving}
            label="Save ref"
            onClick={() => void commit()}
          >
            <CheckIcon className="size-4" />
          </IconAction>
          <IconAction disabled={saving} label="Cancel" onClick={stopEdit}>
            <XIcon className="size-4" />
          </IconAction>
          {value !== null && (
            <button
              className={cn(
                "inline-flex h-9 shrink-0 items-center rounded-md px-2 text-xs text-base-content/60 transition-colors hover:bg-base-200 hover:text-base-content disabled:pointer-events-none disabled:opacity-50 sm:h-7",
                FOCUS_RING
              )}
              disabled={saving}
              onClick={() => void clear()}
              type="button"
            >
              Clear
            </button>
          )}
        </div>
        {error && (
          <p className="text-xs text-error" id={errorId} role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (value === null) {
    if (!canEdit) {
      return null;
    }
    return (
      <div className={className} ref={rootRef}>
        <button
          className={cn(
            "inline-flex min-h-9 items-center gap-1 rounded-md px-1.5 text-xs text-base-content/60 transition-colors hover:bg-base-200 hover:text-base-content sm:min-h-7",
            layout === "row" && "-ml-1.5",
            FOCUS_RING
          )}
          onClick={startEdit}
          ref={addButtonRef}
          type="button"
        >
          <PlusIcon className="size-3.5" />
          Add ref
        </button>
      </div>
    );
  }

  return (
    <div className={cn("flex items-start gap-2", className)} ref={rootRef}>
      {layout === "inline" && (
        <span className="shrink-0 pt-2 text-xs text-base-content/60 sm:pt-1.5">
          Ref
        </span>
      )}
      {/* In a properties row a long ref ends in an ellipsis, with the whole
          value in the title (Copy ref still copies all of it). Under a title
          there is room to wrap it. */}
      <span
        className={cn(
          "min-w-0 flex-1 pt-1.5 font-mono text-sm sm:pt-1",
          layout === "row" ? "truncate" : "break-all"
        )}
        title={layout === "row" ? value : undefined}
      >
        {value}
      </span>
      <div className="flex shrink-0 items-center">
        <IconAction label="Copy ref" onClick={() => void copy()}>
          <CopyIcon className="size-3.5" />
        </IconAction>
        {canEdit && (
          <>
            <IconAction
              buttonRef={editButtonRef}
              label="Edit ref"
              onClick={startEdit}
            >
              <PencilSimpleIcon className="size-3.5" />
            </IconAction>
            <IconAction
              disabled={saving}
              label="Clear ref"
              onClick={() => void clear()}
            >
              <XIcon className="size-3.5" />
            </IconAction>
          </>
        )}
      </div>
    </div>
  );
}
