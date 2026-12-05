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
import { cn } from "@/lib/utils";

const COLOR_PALETTE = [
  { hex: "#6B7280", name: "Gray" },
  { hex: "#EF4444", name: "Red" },
  { hex: "#F97316", name: "Orange" },
  { hex: "#EAB308", name: "Yellow" },
  { hex: "#22C55E", name: "Green" },
  { hex: "#14B8A6", name: "Teal" },
  { hex: "#3B82F6", name: "Blue" },
  { hex: "#8B5CF6", name: "Violet" },
  { hex: "#EC4899", name: "Pink" },
  { hex: "#F43F5E", name: "Rose" },
];
const DEFAULT_COLOR = COLOR_PALETTE[5].hex;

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
  const [color, setColor] = React.useState(DEFAULT_COLOR);
  const [statusChoice, setStatusChoice] = React.useState(STATUS_CHOICE_DEFAULT);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");

  function reset() {
    setName("");
    setColor(DEFAULT_COLOR);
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
                  aria-label={`Color: ${c.name}`}
                  aria-pressed={color === c.hex}
                  className={cn(
                    "h-6 w-6 rounded-full border-2 transition-transform outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100",
                    color === c.hex
                      ? "scale-110 border-base-content"
                      : "border-transparent"
                  )}
                  key={c.hex}
                  onClick={() => setColor(c.hex)}
                  style={{ backgroundColor: c.hex }}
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
