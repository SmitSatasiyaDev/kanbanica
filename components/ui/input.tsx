import * as React from "react"

import { cn } from "@/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "input w-full min-w-0 rounded-md border border-base-content/50 bg-transparent py-1 text-base outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-base-content placeholder:text-base-content/60 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 focus:outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-error aria-invalid:input-error md:text-sm dark:aria-invalid:border-error/50",
        className
      )}
      {...props}
    />
  )
}

export { Input }
