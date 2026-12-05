import * as React from "react"

import { cn } from "@/lib/utils"

function Progress({
  className,
  value,
  max = 100,
  ...props
}: React.ComponentProps<"div"> & { value?: number; max?: number }) {
  return (
    <div
      data-slot="progress"
      role="progressbar"
      aria-valuenow={value ?? undefined}
      aria-valuemin={0}
      aria-valuemax={max}
      className={cn(
        "progress relative flex h-0.5 w-full items-center overflow-hidden rounded-full bg-base-200",
        className
      )}
      {...props}
    >
      <div
        data-slot="progress-indicator"
        // The dark fill is lifted toward white: the plain primary measured
        // 2.8:1 on the page and 2.1:1 on the track. Light keeps the primary
        // (8.8:1 on the track).
        className="size-full flex-1 rounded-full bg-primary transition-all dark:bg-[color-mix(in_oklab,var(--color-primary)_75%,white)]"
        style={{ transform: `translateX(-${100 - (value || 0)}%)` }}
      />
    </div>
  )
}

export { Progress }
