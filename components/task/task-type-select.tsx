"use client";

import { TaskTypeBadge, TaskTypeIcon } from "@/components/task/task-type-badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  isTaskType,
  TASK_TYPE_LABELS,
  TASK_TYPES,
  type TaskType,
} from "@/lib/task-types";
import { cn } from "@/lib/utils";

/**
 * Picks a card type. Every option shows its icon and label. `epicDisabled`
 * greys out Epic for a subtask, which can't be one.
 */
export function TaskTypeSelect({
  value,
  onChange,
  disabled,
  epicDisabled = false,
  className,
}: {
  value: string | null | undefined;
  onChange: (next: TaskType) => void;
  disabled?: boolean;
  epicDisabled?: boolean;
  className?: string;
}) {
  const current: TaskType = isTaskType(value) ? value : "task";
  // A person who can't edit the type reads it as a fact, at full contrast,
  // instead of a dimmed control that does nothing.
  if (disabled) {
    return (
      <TaskTypeBadge
        className="min-h-7 px-0.5 text-sm"
        showTask
        type={current}
        withLabel
      />
    );
  }
  return (
    <Select
      disabled={disabled}
      onValueChange={(next) => {
        if (isTaskType(next)) {
          onChange(next);
        }
      }}
      value={current}
    >
      {/* The trigger's own `data-[size=default]:h-10` beats a plain `h-*`, so
          the height is set on the same variant: 44px to tap on a phone, 28px
          from `sm` up, like the other pills in the field rows. */}
      <SelectTrigger
        aria-label="Type"
        className={cn(
          "w-auto gap-1.5 px-2 py-0 text-xs data-[size=default]:h-11 sm:data-[size=default]:h-7",
          className
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" position="popper" sideOffset={4}>
        {TASK_TYPES.map((type) => (
          <SelectItem
            disabled={type === "epic" && epicDisabled}
            key={type}
            value={type}
          >
            {/* The icon carries the type's color; the label stays in the text
                color so it reads at 4.5:1 on light and dark. */}
            <span className="flex items-center gap-1.5">
              <TaskTypeIcon type={type} />
              {TASK_TYPE_LABELS[type]}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
