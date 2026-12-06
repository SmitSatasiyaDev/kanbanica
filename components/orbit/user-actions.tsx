"use client";

import { TrashIcon } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import {
  deleteUserAction,
  setUserPasswordAction,
  setUserRoleAction,
  toggleUserBanAction,
} from "@/app/actions/orbit-users";
import { PasswordInput } from "@/components/common/password-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { ADMIN_ROLE, USER_ROLE } from "@/config/platform";

export function UserRoleForm({
  role,
  userId,
}: {
  role: string | null;
  userId: string;
}) {
  const nextRole = role === ADMIN_ROLE ? USER_ROLE : ADMIN_ROLE;

  async function submit(formData: FormData) {
    const result = await setUserRoleAction(formData);
    if (result.error) {
      toast.error(result.error);
    }
  }

  return (
    <form action={submit}>
      <input name="userId" type="hidden" value={userId} />
      <input name="role" type="hidden" value={nextRole} />
      <Button size="sm" type="submit" variant="secondary">
        Make {nextRole}
      </Button>
    </form>
  );
}

export function UserBanForm({
  banned,
  userId,
}: {
  banned: boolean;
  userId: string;
}) {
  async function submit(formData: FormData) {
    const result = await toggleUserBanAction(formData);
    if (result.error) {
      toast.error(result.error);
    }
  }

  return (
    <form action={submit}>
      <input name="userId" type="hidden" value={userId} />
      <input name="banned" type="hidden" value={String(!banned)} />
      <Button
        size="sm"
        type="submit"
        variant={banned ? "secondary" : "destructive"}
      >
        {banned ? "Unban" : "Ban"}
      </Button>
    </form>
  );
}

// Same bounds as the server action and Better Auth: 8 to 128 characters.
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

/**
 * "Set password": an admin gives another user a new sign-in password, for the
 * person who lost theirs on an instance with no email. The server action
 * checks everything again; this only saves a round trip.
 */
export function UserPasswordButton({
  email,
  userId,
}: {
  email: string;
  userId: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) {
      // Never keep a typed password around once the dialog closes.
      setNewPassword("");
      setConfirmPassword("");
      setError(null);
    }
  }

  function validate(): string | null {
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
    }
    if (newPassword.length > MAX_PASSWORD_LENGTH) {
      return `Password must be at most ${MAX_PASSWORD_LENGTH} characters.`;
    }
    if (newPassword !== confirmPassword) {
      return "The passwords don't match.";
    }
    return null;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const invalid = validate();
    setError(invalid);
    if (invalid) {
      return;
    }

    setSaving(true);
    const data = new FormData();
    data.set("userId", userId);
    data.set("newPassword", newPassword);
    data.set("confirmPassword", confirmPassword);
    try {
      const result = await setUserPasswordAction(data);
      if (result.error) {
        setError(result.error);
        return;
      }
      changeOpen(false);
      toast.success(`Password set for ${email}`, {
        description: "They are signed out everywhere.",
      });
    } catch {
      // A network error or an unexpected server failure: keep the dialog open
      // and let the admin try again.
      setError("Couldn't set the password. Try again.");
    } finally {
      // Without this the fields and Cancel stay disabled after a failure.
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        size="sm"
        type="button"
        variant="secondary"
      >
        Set password
      </Button>
      <Dialog onOpenChange={changeOpen} open={open}>
        <DialogContent className="min-w-0 sm:max-w-sm">
          <form className="flex min-w-0 flex-col gap-4" onSubmit={submit}>
            <div className="min-w-0">
              <DialogTitle className="text-base font-bold">
                Set password
              </DialogTitle>
              <DialogDescription className="mt-1 whitespace-normal break-words text-sm text-base-content/60">
                Sets a new password for {email} and signs them out everywhere.
                Tell them the new password yourself; it is not emailed.
              </DialogDescription>
            </div>

            <div className="space-y-2">
              <Label htmlFor="orbit-new-password">New password</Label>
              <PasswordInput
                autoComplete="new-password"
                disabled={saving}
                id="orbit-new-password"
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                value={newPassword}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="orbit-confirm-password">Confirm password</Label>
              <PasswordInput
                autoComplete="new-password"
                disabled={saving}
                id="orbit-confirm-password"
                onChange={(e) => setConfirmPassword(e.target.value)}
                value={confirmPassword}
              />
            </div>

            {error && (
              <Alert
                className="overflow-hidden rounded-xl"
                variant="destructive"
              >
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <div className="flex min-w-0 gap-2">
              <Button
                className="flex-1"
                disabled={saving}
                onClick={() => changeOpen(false)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <Button className="flex-1 gap-2" disabled={saving} type="submit">
                {saving && <Spinner className="size-4" />}
                {saving ? "Saving…" : "Set password"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function UserDeleteButton({
  afterDeleteHref,
  currentUserId,
  email,
  userId,
}: {
  // Where to go after a successful delete. Set it on a page about this user,
  // which no longer exists afterwards. Without it the page just refreshes.
  afterDeleteHref?: string;
  currentUserId: string;
  email: string;
  userId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  if (userId === currentUserId) {
    return null;
  }

  async function confirmDelete() {
    setDeleting(true);
    const result = await deleteUserAction(userId);
    setDeleting(false);

    if (result.error) {
      toast.error(result.error);
      return;
    }

    setOpen(false);
    toast.success(`Deleted ${email}`);
    if (afterDeleteHref) {
      router.push(afterDeleteHref);
    } else {
      router.refresh();
    }
  }

  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        size="sm"
        type="button"
        variant="destructive"
      >
        Delete
      </Button>
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent className="min-w-0 sm:max-w-sm text-center">
          <div className="flex min-w-0 flex-col items-center gap-3 pt-2">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-error/10">
              <TrashIcon className="size-6 text-error" weight="fill" />
            </div>
            <div className="w-full min-w-0">
              <DialogTitle className="text-base font-bold">
                Delete user
              </DialogTitle>
              <p className="mt-1 w-full whitespace-normal break-words text-sm text-base-content/60">
                This permanently deletes {email} and their personal data:
                memberships, assignments, notifications and sessions. Their
                comments and activity stay, shown as &ldquo;Deleted User&rdquo;.
                This can&rsquo;t be undone.
              </p>
            </div>
          </div>
          <div className="mt-2 flex min-w-0 gap-2">
            <Button
              className="flex-1"
              disabled={deleting}
              onClick={() => setOpen(false)}
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              className="flex-1"
              disabled={deleting}
              onClick={confirmDelete}
              variant="destructive"
            >
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
