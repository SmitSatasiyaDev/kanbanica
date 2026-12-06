"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

export function ImpersonationBanner({
  name,
  userId,
}: {
  name: string;
  userId: string;
}) {
  const [pending, setPending] = useState(false);

  async function handleStop() {
    setPending(true);
    try {
      const { error } = await authClient.admin.stopImpersonating();
      if (error) {
        throw new Error(error.message);
      }
      window.location.assign(`/orbit/users/${userId}`);
    } catch {
      toast.error("Couldn't exit impersonation. Sign out to end it.");
      setPending(false);
    }
  }

  return (
    <div className="fixed inset-x-4 bottom-4 z-50 mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-xl bg-error px-4 py-2 text-center text-error-content text-sm shadow-lg">
      <span>
        You are viewing as <strong>{name}</strong> (impersonation mode)
      </span>
      <Button
        className="rounded-md"
        disabled={pending}
        onClick={handleStop}
        size="sm"
        type="button"
        variant="outline"
      >
        Exit impersonation
      </Button>
    </div>
  );
}
