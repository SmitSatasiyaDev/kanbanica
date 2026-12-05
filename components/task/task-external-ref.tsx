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
  EXTERNAL_REF_INVALID_ERROR,
  normalizeExternalRef,
} from "@/lib/external-ref";
import { cn } from "@/lib/utils";

const iconButton =
  "flex size-9 shrink-0 items-center justify-center rounded-md text-base-content/60 transition-colors hover:bg-base-200 hover:text-base-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100 disabled:pointer-events-none disabled:opacity-50 sm:size-7";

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
 */
export function TaskExternalRef({
  value,
  canEdit,
  onSave,
  className,
}: {
  value: string | null;
  canEdit: boolean;
  onSave: (next: string | null) => Promise<{ error?: string }>;
  className?: string;
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const editButtonRef = React.useRef<HTMLButtonElement>(null);
  const addButtonRef = React.useRef<HTMLButtonElement>(null);
  const returnFocus = React.useRef(false);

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

  const stopEdit = React.useCallback(() => {
    returnFocus.current = true;
    setError(null);
    setEditing(false);
  }, []);

  // Escape cancels the edit and stops there. The task panel closes on Escape
  // from a listener on the document in the capture phase, so this one sits on
  // the window, which sees the key first.
  React.useEffect(() => {
    if (!editing) {
      return;
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && document.activeElement === inputRef.current) {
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

  async function save(next: string | null) {
    setSaving(true);
    const res = await onSave(next);
    setSaving(false);
    if (res.error) {
      toast.error(res.error);
      return false;
    }
    return true;
  }

  async function commit() {
    const next = normalizeExternalRef(draft);
    if (next === null) {
      setError(EXTERNAL_REF_INVALID_ERROR);
      return;
    }
    if (next === value) {
      stopEdit();
      return;
    }
    if (await save(next)) {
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
      <div className={cn("space-y-1", className)}>
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs text-base-content/60">Ref</span>
          <Input
            aria-describedby={error ? "external-ref-error" : undefined}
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
        </div>
        {error && (
          <p
            className="text-xs text-error"
            id="external-ref-error"
            role="alert"
          >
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
      <div className={className}>
        <button
          className="inline-flex min-h-9 items-center gap-1 rounded-md px-1.5 text-xs text-base-content/60 transition-colors hover:bg-base-200 hover:text-base-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100 sm:min-h-7"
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
    <div className={cn("flex items-start gap-2", className)}>
      <span className="shrink-0 pt-2 text-xs text-base-content/60 sm:pt-1.5">
        Ref
      </span>
      <span className="min-w-0 flex-1 break-all pt-1.5 font-mono text-sm sm:pt-1">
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
              onClick={() => void save(null)}
            >
              <XIcon className="size-3.5" />
            </IconAction>
          </>
        )}
      </div>
    </div>
  );
}
