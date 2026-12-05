"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { createList } from "@/app/actions/list";
import type { CopyStatusSource } from "@/components/common/status-choice-field";
import { StatusChoiceField } from "@/components/common/status-choice-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { STATUS_CHOICE_DEFAULT, statusChoiceInput } from "@/lib/status-choice";

const COLOR_PALETTE = [
  "#6B7280",
  "#EF4444",
  "#F97316",
  "#EAB308",
  "#22C55E",
  "#14B8A6",
  "#3B82F6",
  "#8B5CF6",
  "#EC4899",
  "#F43F5E",
];

interface CreateListModalProps {
  /** Projects whose statuses can be copied, next to the two templates. */
  copySources?: CopyStatusSource[];
  onOpenChange: (open: boolean) => void;
  open: boolean;
  spaceId: string;
  workspaceId: string;
}

export function CreateListModal({
  copySources = [],
  open,
  onOpenChange,
  workspaceId,
  spaceId,
}: CreateListModalProps) {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [color, setColor] = React.useState(COLOR_PALETTE[5]);
  const [statusChoice, setStatusChoice] = React.useState(STATUS_CHOICE_DEFAULT);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");

  function reset() {
    setName("");
    setColor(COLOR_PALETTE[5]);
    setStatusChoice(STATUS_CHOICE_DEFAULT);
    setError("");
  }

  function handleOpenChange(val: boolean) {
    if (!val) {
      reset();
    }
    onOpenChange(val);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("List name is required");
      return;
    }

    setLoading(true);
    setError("");

    const result = await createList(workspaceId, spaceId, {
      name: name.trim(),
      color,
      ...statusChoiceInput(
        statusChoice,
        copySources.map((s) => s.id)
      ),
    });

    setLoading(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }

    handleOpenChange(false);
    router.push(`/${workspaceId}/${spaceId}/list/${result.listId}`);
  }

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create List</DialogTitle>
        </DialogHeader>

        <form className="min-w-0 space-y-4 pt-2" onSubmit={handleSubmit}>
          <div className="space-y-1.5">
            <Label htmlFor="list-name">Name</Label>
            <Input
              autoFocus
              disabled={loading}
              id="list-name"
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Backlog, Sprint 1, Bug Reports"
              value={name}
            />
          </div>

          <div className="space-y-1.5">
            <Label>Color</Label>
            <div className="flex flex-wrap gap-1.5">
              {COLOR_PALETTE.map((c) => (
                <button
                  aria-label={`Color ${c}`}
                  aria-pressed={color === c}
                  className="h-6 w-6 rounded-full transition-all focus-visible:outline-2 focus-visible:outline-base-content focus-visible:outline-offset-2"
                  key={c}
                  onClick={() => setColor(c)}
                  style={{
                    backgroundColor: c,
                    boxShadow:
                      color === c
                        ? `0 0 0 2px white, 0 0 0 4px ${c}`
                        : undefined,
                  }}
                  type="button"
                />
              ))}
            </div>
          </div>

          <StatusChoiceField
            copySources={copySources}
            id="list-statuses"
            onValueChange={setStatusChoice}
            value={statusChoice}
          />

          {error && <p className="text-sm text-error">{error}</p>}

          <DialogFooter>
            <Button
              disabled={loading}
              onClick={() => handleOpenChange(false)}
              type="button"
              variant="ghost"
            >
              Cancel
            </Button>
            <Button disabled={loading || !name.trim()} type="submit">
              {loading ? "Creating…" : "Create List"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
