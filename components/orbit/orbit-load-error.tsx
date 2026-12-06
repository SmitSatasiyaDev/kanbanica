"use client";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { orbitLoadErrorMessage } from "./orbit-fetcher";

export function OrbitLoadError({ error }: { error: unknown }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>{orbitLoadErrorMessage(error)}</AlertDescription>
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
    </Alert>
  );
}
