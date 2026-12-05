"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { createSpace } from "@/app/actions/space";
import { EmojiPickerPopover } from "@/components/common/emoji-picker-popover";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

const COLORS = [
  "#EF4444",
  "#F97316",
  "#F59E0B",
  "#22C55E",
  "#14B8A6",
  "#3B82F6",
  "#8B5CF6",
  "#EC4899",
  "#6B7280",
  "#0EA5E9",
];

export interface CopyStatusSource {
  firstListName: string;
  id: string;
  logoEmoji: string | null;
  name: string;
}

interface CreateSpaceModalProps {
  /** Projects whose statuses can be copied. Empty or omitted hides the Statuses field. */
  copySources?: CopyStatusSource[];
  onOpenChange: (open: boolean) => void;
  open: boolean;
  workspaceId: string;
}

const DEFAULT_STATUSES_VALUE = "default";
const DEFAULT_STATUSES_LABEL = "Default (Todo, In Progress, Review, Done)";
const STATUSES_HINT_ID = "space-statuses-hint";
// Let the label span inside a SelectItem shrink so its text can truncate.
const STATUS_ITEM_CLASS = "[&>span:last-child]:min-w-0";

function sourceLabel(source: CopyStatusSource) {
  return `${source.logoEmoji ? `${source.logoEmoji} ` : ""}${source.name}`;
}

export function CreateSpaceModal({
  copySources = [],
  open,
  onOpenChange,
  workspaceId,
}: CreateSpaceModalProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [color, setColor] = useState(COLORS[5]);
  const [logoEmoji, setLogoEmoji] = useState<string | null>(null);
  const [isPrivate, setIsPrivate] = useState(false);
  const [copyFrom, setCopyFrom] = useState(DEFAULT_STATUSES_VALUE);
  const copySource = copySources.find((s) => s.id === copyFrom);
  // A source that vanished from copySources while the dialog is open falls
  // back to the default, so the trigger is never blank and a stale id is
  // never submitted.
  const statusesValue = copySource ? copyFrom : DEFAULT_STATUSES_VALUE;
  const statusesLabel = copySource
    ? sourceLabel(copySource)
    : DEFAULT_STATUSES_LABEL;

  // Drop the Statuses choice whenever the dialog closes (Cancel, Escape,
  // outside click or success), and clear a source that no longer exists.
  useEffect(() => {
    if (!open || (copyFrom !== DEFAULT_STATUSES_VALUE && !copySource)) {
      setCopyFrom(DEFAULT_STATUSES_VALUE);
    }
  }, [open, copyFrom, copySource]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      return;
    }
    startTransition(async () => {
      const result = await createSpace(workspaceId, {
        name,
        color,
        logoEmoji,
        isPrivate,
        copyStatusesFrom: copySource ? copySource.id : null,
      });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success("Project created");
      setName("");
      setColor(COLORS[5]);
      setLogoEmoji(null);
      setIsPrivate(false);
      onOpenChange(false);
      router.push(`/${workspaceId}/${result.spaceId}/list/${result.listId}`);
    });
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create a Project</DialogTitle>
        </DialogHeader>

        <form className="min-w-0 space-y-5 pt-2" onSubmit={handleSubmit}>
          <div className="space-y-1.5">
            <Label htmlFor="space-name">Name</Label>
            <div className="flex items-center gap-2">
              <EmojiPickerPopover
                color={color}
                onChange={setLogoEmoji}
                value={logoEmoji}
              />
              <Input
                autoFocus
                id="space-name"
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Backend API"
                required
                value={name}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Color</Label>
            <div className="flex flex-wrap gap-2">
              {COLORS.map((c) => (
                <button
                  className={cn(
                    "h-7 w-7 rounded-full border-2 transition-transform hover:scale-110",
                    color === c
                      ? "scale-110 border-base-content"
                      : "border-transparent"
                  )}
                  key={c}
                  onClick={() => setColor(c)}
                  style={{ backgroundColor: c }}
                  type="button"
                />
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Visibility</Label>
            <div className="flex gap-3">
              {(["public", "private"] as const).map((v) => (
                <button
                  className={cn(
                    "flex-1 rounded-md border px-3 py-2 text-left text-sm transition-colors",
                    (v === "private") === isPrivate
                      ? "border-primary bg-primary/5 font-medium"
                      : "border-base-300 hover:bg-base-200"
                  )}
                  key={v}
                  onClick={() => setIsPrivate(v === "private")}
                  type="button"
                >
                  {v === "public" ? "🌐 Public" : "🔒 Private"}
                  <p className="mt-0.5 font-normal text-base-content/60 text-xs">
                    {v === "public"
                      ? "All workspace members"
                      : "Only invited members"}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {copySources.length > 0 && (
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="space-statuses">Statuses</Label>
              <Select onValueChange={setCopyFrom} value={statusesValue}>
                <SelectTrigger
                  aria-describedby={copySource ? STATUSES_HINT_ID : undefined}
                  className="w-full min-w-0"
                  id="space-statuses"
                  title={statusesLabel}
                >
                  <SelectValue className="min-w-0" />
                </SelectTrigger>
                <SelectContent className="p-1.5">
                  <SelectItem
                    className={STATUS_ITEM_CLASS}
                    title={DEFAULT_STATUSES_LABEL}
                    value={DEFAULT_STATUSES_VALUE}
                  >
                    <span
                      className="min-w-0 truncate"
                      title={DEFAULT_STATUSES_LABEL}
                    >
                      {DEFAULT_STATUSES_LABEL}
                    </span>
                  </SelectItem>
                  {copySources.map((source) => {
                    const label = sourceLabel(source);
                    return (
                      <SelectItem
                        className={STATUS_ITEM_CLASS}
                        key={source.id}
                        title={label}
                        value={source.id}
                      >
                        <span className="min-w-0 truncate" title={label}>
                          {label}
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
              {copySource && (
                <p
                  className="break-words text-base-content/60 text-xs"
                  id={STATUSES_HINT_ID}
                >
                  {`Copies statuses from "${copySource.firstListName}" in ${copySource.name}.`}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button
              className="w-full sm:w-auto"
              disabled={pending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              className="w-full gap-2 sm:w-auto"
              disabled={pending || !name.trim()}
              type="submit"
            >
              {pending && <Spinner className="size-4" />}
              Create Project
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
