"use client";

import { UserPlusIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { toast } from "sonner";
import { saveIntegrationSettingsAction } from "@/app/actions/integrations";
import { OnOffBadge } from "@/components/orbit/settings/on-off-badge";
import { Switch } from "@/components/ui/switch";
import type { IntegrationSettingsSummary } from "@/lib/integration-settings";

type Auth = IntegrationSettingsSummary["auth"];

interface Props {
  initial: Auth;
}

/** Platform-wide switch for open sign-up. Saves immediately on toggle (no
 * Save button) and applies with no restart. Sign-in is never affected: anyone
 * with an account can always sign in, with any method. */
export function PasswordSignupSettingsForm({ initial }: Props) {
  const [enabled, setEnabled] = useState(initial.passwordSignupEnabled);
  const [saving, setSaving] = useState(false);

  async function handleChange(next: boolean) {
    // Never `disabled` while saving: a disabled switch drops keyboard focus.
    // A change during the save is ignored, and the switch says it is busy.
    if (saving) {
      return;
    }
    const previous = enabled;
    setEnabled(next);
    setSaving(true);
    try {
      const result = await saveIntegrationSettingsAction({
        auth: { passwordSignupEnabled: next },
      });
      if ("error" in result) {
        setEnabled(previous);
        toast.error(result.error);
        return;
      }
      toast.success(
        next ? "Open sign-up turned on." : "Open sign-up turned off."
      );
    } catch {
      setEnabled(previous);
      toast.error("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-base-300 bg-elevated">
      <div className="flex items-center gap-3.5 px-5 py-4 sm:px-6">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-base-200 text-base-content">
          <UserPlusIcon className="size-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-base-content">
              Open sign-up
            </h3>
            <OnOffBadge on={enabled} />
          </div>
          <p className="mt-0.5 text-xs font-normal text-base-content/60">
            While on, anyone can create an account with a password, a magic link
            or Google. While off, a new account needs a workspace invitation or
            an invite link. Everyone who has an account can always sign in,
            including with a password they set on their Profile.
          </p>
        </div>
        <Switch
          aria-busy={saving}
          aria-label="Open sign-up"
          checked={enabled}
          onCheckedChange={handleChange}
        />
      </div>
      {!enabled && (
        <p className="border-t border-base-300 bg-warning/10 px-5 py-3 text-xs text-base-content/80 sm:px-6">
          Registration is <strong>closed</strong>: the instance is invite-only.
          New people need an invitation or an invite link.
        </p>
      )}
    </div>
  );
}
