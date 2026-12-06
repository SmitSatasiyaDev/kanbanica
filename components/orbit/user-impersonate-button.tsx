"use client";

import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { impersonationLandingUrl } from "@/lib/orbit/impersonation-url";

export function UserImpersonateButton({ userId }: { userId: string }) {
  const [pending, setPending] = React.useState(false);

  async function impersonate() {
    setPending(true);
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(userId)}/impersonate`,
        { method: "POST" }
      );
      const body: unknown = await res.json().catch(() => null);
      if (res.ok) {
        // A full page load, so the new session cookie is used from the first
        // request. "/" sends the admin through /post-auth to the app.
        window.location.assign(impersonationLandingUrl(body));
        return;
      }
      const message =
        typeof body === "object" &&
        body !== null &&
        typeof (body as { error?: unknown }).error === "string"
          ? (body as { error: string }).error
          : "Couldn't impersonate this user.";
      toast.error(message);
    } catch {
      toast.error("Couldn't impersonate this user.");
    }
    setPending(false);
  }

  return (
    <Button
      disabled={pending}
      onClick={impersonate}
      size="sm"
      type="button"
      variant="outline"
    >
      {pending ? "Starting…" : "Impersonate"}
    </Button>
  );
}
