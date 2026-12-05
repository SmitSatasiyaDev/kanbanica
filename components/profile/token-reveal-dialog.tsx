"use client";

import { CopyIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface TokenRevealDialogProps {
  appUrl: string;
  /** The token belongs to an agent, so the warning says the agent acts for you. */
  forAgent?: boolean;
  onDone: () => void;
  open: boolean;
  /** Name `claude mcp add` registers the server under. */
  serverName?: string;
  title?: string;
  /** The plain token. Held by the caller only while this dialog is open. */
  token: string | null;
}

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success("Copied");
  } catch {
    toast.error("Could not copy. Select the text and copy it manually.");
  }
}

/**
 * One-time token reveal. Escape, a click outside and the X are ignored: only
 * the explicit "I've copied it" button closes the dialog, so the token is not
 * lost by accident.
 */
export function TokenRevealDialog({
  open,
  token,
  appUrl,
  onDone,
  title = "Copy your token",
  serverName = "kanbanica",
  forAgent = false,
}: TokenRevealDialogProps) {
  const setupCommand = token
    ? `claude mcp add --transport http ${serverName} ${appUrl}/api/mcp --header "Authorization: Bearer ${token}"`
    : "";

  return (
    <Dialog
      onOpenChange={() => {
        // Every dismissal path is ignored; see the button below.
      }}
      open={open && token !== null}
    >
      <DialogContent
        className="sm:max-w-lg"
        onEscapeKeyDown={(event) => event.preventDefault()}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            This is the only time the token is shown. Store it somewhere safe
            before closing.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex gap-2">
            <Input
              aria-label="API token"
              className="font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
              readOnly
              value={token ?? ""}
            />
            <Button
              aria-label="Copy token"
              onClick={() => token && copyText(token)}
              size="icon"
              variant="outline"
            >
              <CopyIcon className="size-4" />
            </Button>
          </div>
          <p className="rounded-md bg-warning/10 px-3 py-2 text-base-content/80 text-xs">
            {forAgent
              ? "Treat this like a password. This token lets the agent act for you within its grants. You won't be able to see it again; if you lose it, revoke it and issue a new token."
              : "Treat this like a password. Anyone with it can act as you within the scope you chose. You won't be able to see it again; if you lose it, revoke it and create a new one."}
          </p>
          <div className="space-y-2">
            <Label className="text-base-content/60 text-xs">
              Connect Claude Code
            </Label>
            <div className="flex items-start gap-2">
              <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all rounded-md border border-base-300 bg-base-200 px-3 py-2 font-mono text-xs">
                {setupCommand}
              </pre>
              <Button
                aria-label="Copy setup command"
                onClick={() => copyText(setupCommand)}
                size="icon"
                variant="outline"
              >
                <CopyIcon className="size-4" />
              </Button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button onClick={onDone}>I've copied it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
