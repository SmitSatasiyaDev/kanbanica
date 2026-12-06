"use client";

import { WarningIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { toast } from "sonner";
import { deleteWorkspace } from "@/app/actions/workspace";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";

interface SecuritySettingsProps {
  workspaceId: string;
  workspaceName: string;
}

export function SecuritySettings({
  workspaceId,
  workspaceName,
}: SecuritySettingsProps) {
  const [pending, setPending] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");

  async function confirmDelete() {
    setPending(true);
    const result = await deleteWorkspace({
      workspaceId,
      confirmName: deleteConfirm,
    });
    if ("error" in result) {
      toast.error(result.error);
      setPending(false);
      return;
    }
    toast.success("Workspace deleted");
    // The workspace is now deleted, so its route 404s — do a hard navigation to
    // a still-valid destination (another workspace, or the create-workspace step)
    // rather than a client refresh of the dead route. Keep `pending` true so the
    // button stays in its loading state until the page unloads.
    window.location.assign(
      result.nextWorkspaceId ? `/${result.nextWorkspaceId}` : "/onboarding"
    );
  }

  return (
    <div className="space-y-6">
      {/* Danger Zone */}
      <Card className="border-error/50">
        <CardHeader>
          <CardTitle className="normal-case tracking-normal text-base font-semibold text-error">
            Danger Zone
          </CardTitle>
          <CardDescription>
            Deleting the workspace permanently removes all Spaces, Lists, Tasks,
            comments and files. This cannot be undone.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Dialog
            onOpenChange={(open) => {
              setDeleteOpen(open);
              if (!open) {
                setDeleteConfirm("");
              }
            }}
            open={deleteOpen}
          >
            <DialogTrigger asChild>
              <Button className="gap-2" variant="destructive">
                <WarningIcon className="size-4" />
                Delete workspace
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Delete {workspaceName}?</DialogTitle>
                <DialogDescription>
                  All data will be permanently deleted. There is no recovery
                  period. Type the workspace name to confirm.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                <Label htmlFor="delete-confirm">
                  Type{" "}
                  <span className="normal-case font-semibold tracking-normal">
                    {workspaceName.trim()}
                  </span>{" "}
                  to confirm
                </Label>
                <Input
                  id="delete-confirm"
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  value={deleteConfirm}
                />
              </div>
              <DialogFooter>
                <Button onClick={() => setDeleteOpen(false)} variant="outline">
                  Cancel
                </Button>
                <Button
                  className="gap-2"
                  disabled={
                    pending || deleteConfirm.trim() !== workspaceName.trim()
                  }
                  onClick={confirmDelete}
                  variant="destructive"
                >
                  {pending && <Spinner className="size-4" />}
                  Delete forever
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </CardContent>
      </Card>
    </div>
  );
}
