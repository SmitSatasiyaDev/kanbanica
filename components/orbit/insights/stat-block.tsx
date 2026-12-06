import Link from "next/link";
import { cn } from "@/lib/utils";

interface StatBlockProps {
  /** Opens this page when set. Use it for a number that has a list behind it. */
  href?: string;
  label: string;
  /** The period or scope of the number, shown under the value. */
  note?: string;
  /** Already formatted, so a zero stays `0`. */
  value: string;
}

export function StatBlock({ href, label, note, value }: StatBlockProps) {
  const body = (
    <>
      <p className="text-base-content/60 text-sm">{label}</p>
      <p className="mt-2 font-black text-3xl tabular-nums tracking-normal">
        {value}
      </p>
      {note ? (
        <p className="mt-1 text-base-content/60 text-xs">{note}</p>
      ) : null}
    </>
  );

  const surface =
    "block rounded-xl border border-base-300 bg-elevated p-4 sm:p-6";

  if (href) {
    return (
      <Link
        className={cn(
          surface,
          "transition-colors hover:bg-base-200/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100"
        )}
        href={href}
      >
        {body}
      </Link>
    );
  }

  return <div className={surface}>{body}</div>;
}
