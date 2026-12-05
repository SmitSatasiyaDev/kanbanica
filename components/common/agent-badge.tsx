import { RobotIcon } from "@phosphor-icons/react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

// Marks a row that an agent wrote. The text is the label; the icon is
// decoration, so the badge reads "Agent" to a screen reader.
export function AgentBadge({ className }: { className?: string }) {
  return (
    <Badge
      className={cn(
        "gap-1 rounded-md border border-base-300 px-1.5 py-0.5 font-medium text-[11px] text-base-content/70 leading-none",
        className
      )}
      variant="outline"
    >
      <RobotIcon aria-hidden="true" />
      Agent
    </Badge>
  );
}
