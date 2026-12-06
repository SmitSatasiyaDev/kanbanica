"use client";

import Link from "next/link";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { OrbitFetchError, orbitLoadErrorMessage } from "./orbit-fetcher";

interface OrbitLoadErrorProps {
  /** Where a 404 sends the admin. Pass it with `backLabel`, for example `/orbit/tickets`. */
  backHref?: string;
  /** Link text for `backHref`, for example "Back to tickets". */
  backLabel?: string;
  error: unknown;
}

/**
 * A failed Orbit load. The action fits the failure: a 404 cannot be fixed by
 * reloading, so it links back to the list (or the overview when the page gave
 * no list); an ended session (401, 403) and everything else offers Reload.
 */
export function OrbitLoadError({
  backHref,
  backLabel,
  error,
}: OrbitLoadErrorProps) {
  const notFound = error instanceof OrbitFetchError && error.status === 404;

  return (
    // overflow-hidden: the Alert's side stripe is square and would poke out of
    // the rounded corners.
    <Alert className="overflow-hidden rounded-xl" variant="destructive">
      <AlertDescription>{orbitLoadErrorMessage(error)}</AlertDescription>
      {notFound ? (
        // In the flow under the text, not the corner slot: a link label is
        // longer than "Reload" and would run into the message at 390.
        <div className="mt-2">
          <Button asChild size="xs" variant="outline">
            <Link href={backHref ?? "/orbit"}>
              {backHref ? (backLabel ?? "Go back") : "Back to overview"}
            </Link>
          </Button>
        </div>
      ) : (
        <AlertAction>
          <Button
            onClick={() => window.location.reload()}
            size="xs"
            type="button"
            variant="outline"
          >
            Reload
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}
