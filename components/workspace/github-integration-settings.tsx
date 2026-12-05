"use client";

import {
  CopyIcon,
  GithubLogoIcon,
  PlusIcon,
  TrashIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { toast } from "sonner";
import {
  connectRepositoryAction,
  regenerateWebhookSecretAction,
  removeRepositoryAction,
  revokePreviousSecretAction,
  setAutoStatusAction,
} from "@/app/actions/git-integration";
import { formatAgentTime } from "@/components/agents/format-agent-time";
import { useTimezone } from "@/components/common/timezone-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { RepoBindingView } from "@/lib/git/binding-types";
import { MAX_REPOSITORIES_PER_WORKSPACE } from "@/lib/git/binding-types";

const NETWORK_ERROR = "Network error. Please try again.";
const AT_LIMIT = `A workspace can connect at most ${MAX_REPOSITORIES_PER_WORKSPACE} repositories.`;

// The one-time secret. It lives in this component's state only while the
// dialog is open and is dropped when the dialog is dismissed.
interface Reveal {
  /** ISO time the previous secret keeps working until, after a regenerate. */
  previousActiveUntil: string | null;
  repo: string;
  secret: string;
  url: string;
}

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success("Copied");
  } catch {
    toast.error("Could not copy. Select the text and copy it manually.");
  }
}

// A value shown in full (it wraps instead of scrolling, so none of it is cut
// off on a narrow screen) with a copy button. Clicking it selects all of it.
function RevealField({
  label,
  value,
  copyLabel,
}: {
  label: string;
  value: string;
  copyLabel: string;
}) {
  return (
    <div className="space-y-2">
      <p className="font-semibold text-xs uppercase tracking-wide">{label}</p>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 select-all whitespace-pre-wrap break-all rounded-md border border-base-300 bg-base-200 px-3 py-2 font-mono text-xs">
          {value}
        </code>
        <Button
          aria-label={copyLabel}
          onClick={() => copyText(value)}
          size="icon"
          type="button"
          variant="outline"
        >
          <CopyIcon className="size-4" />
        </Button>
      </div>
    </div>
  );
}

interface Props {
  bindings: RepoBindingView[];
  /** The workspace's card key prefix, or null when none is set. */
  cardKeyPrefix: string | null;
  /** The server's clock (ISO), so relative times match on server and client. */
  now: string;
  workspaceId: string;
}

interface RepoRowProps {
  binding: RepoBindingView;
  busy: boolean;
  now: Date;
  onRegenerate: (binding: RepoBindingView) => void;
  onRemove: (binding: RepoBindingView) => void;
  onRevokePrevious: (binding: RepoBindingView) => void;
  onToggleAuto: (binding: RepoBindingView, next: boolean) => Promise<boolean>;
}

function RepoRow({
  binding,
  busy,
  now,
  onRegenerate,
  onRemove,
  onRevokePrevious,
  onToggleAuto,
}: RepoRowProps) {
  const timeZone = useTimezone();
  const autoLabelId = useId();
  const [auto, setAuto] = useState(binding.autoStatus);
  const [toggling, setToggling] = useState(false);

  const lastDelivery = binding.lastDeliveryAt
    ? formatAgentTime(binding.lastDeliveryAt, now, timeZone)
    : null;
  const graceUntil = binding.previousSecretActiveUntil
    ? formatAgentTime(binding.previousSecretActiveUntil, now, timeZone).title
    : null;

  async function handleToggle(next: boolean) {
    setAuto(next);
    setToggling(true);
    const saved = await onToggleAuto(binding, next);
    if (!saved) {
      setAuto(!next);
    }
    setToggling(false);
  }

  return (
    <li className="space-y-3 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <GithubLogoIcon className="size-4 shrink-0 text-base-content/60" />
            <a
              className="min-w-0 break-all rounded-sm font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100"
              href={`https://github.com/${binding.repoFullName}`}
              rel="noreferrer"
              target="_blank"
            >
              {binding.repoFullName}
            </a>
          </div>
          <p
            className="mt-1 pl-6 text-base-content/60 text-xs"
            suppressHydrationWarning
          >
            {lastDelivery ? (
              <>
                Last delivery{" "}
                <time
                  dateTime={binding.lastDeliveryAt ?? undefined}
                  title={lastDelivery.title}
                >
                  {lastDelivery.text}
                </time>
              </>
            ) : (
              "No deliveries yet"
            )}
          </p>
        </div>
        <Button
          className="shrink-0"
          disabled={busy}
          onClick={() => onRemove(binding)}
          size="xs"
          type="button"
          variant="destructive"
        >
          Remove
        </Button>
      </div>

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-medium text-sm" id={autoLabelId}>
            Move cards automatically
          </p>
          <p className="text-base-content/60 text-xs">
            Cards move as branches and pull requests open and merge. Links are
            added either way.
          </p>
        </div>
        <Switch
          aria-labelledby={autoLabelId}
          checked={auto}
          disabled={toggling}
          onCheckedChange={handleToggle}
        />
      </div>

      {!binding.secretReadable && (
        <p className="flex items-start gap-2 text-error text-sm" role="alert">
          <WarningIcon className="mt-0.5 size-4 shrink-0" weight="fill" />
          Secret unreadable: regenerate it.
        </p>
      )}
      {graceUntil && (
        <p className="text-base-content/60 text-xs" suppressHydrationWarning>
          The old secret keeps working until {graceUntil}.
        </p>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        <Button
          disabled={busy}
          onClick={() => onRegenerate(binding)}
          size="xs"
          type="button"
          variant="outline"
        >
          {busy && <Spinner className="size-3" />}
          Regenerate secret
        </Button>
        {binding.previousSecretActiveUntil && (
          <Button
            disabled={busy}
            onClick={() => onRevokePrevious(binding)}
            size="xs"
            type="button"
            variant="outline"
          >
            Stop accepting the old secret
          </Button>
        )}
      </div>
    </li>
  );
}

export function GithubIntegrationSettings({
  bindings,
  cardKeyPrefix,
  now,
  workspaceId,
}: Props) {
  const router = useRouter();
  const timeZone = useTimezone();
  const serverNow = new Date(now);
  const atLimit = bindings.length >= MAX_REPOSITORIES_PER_WORKSPACE;

  // Connect dialog.
  const [connectOpen, setConnectOpen] = useState(false);
  const [repoInput, setRepoInput] = useState("");
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const repoInputId = useId();
  const repoErrorId = useId();

  // One-time secret.
  const [reveal, setReveal] = useState<Reveal | null>(null);

  // Per-row action in flight (regenerate, revoke), by binding id.
  const [busyId, setBusyId] = useState<string | null>(null);

  // Remove confirmation. `removeTarget` stays set while the dialog fades out so
  // its text doesn't blank.
  const [removeTarget, setRemoveTarget] = useState<RepoBindingView | null>(
    null
  );
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removing, setRemoving] = useState(false);

  function openConnect() {
    setRepoInput("");
    setConnectError(null);
    setConnectOpen(true);
  }

  function closeConnect() {
    if (!connecting) {
      setConnectOpen(false);
    }
  }

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    setConnectError(null);
    setConnecting(true);
    try {
      const result = await connectRepositoryAction(workspaceId, repoInput);
      if ("error" in result) {
        setConnectError(result.error);
        return;
      }
      setConnectOpen(false);
      setReveal({
        repo: result.binding.repoFullName,
        url: result.binding.webhookUrl,
        secret: result.secret,
        previousActiveUntil: null,
      });
      router.refresh();
    } catch {
      setConnectError(NETWORK_ERROR);
    } finally {
      setConnecting(false);
    }
  }

  async function handleRegenerate(binding: RepoBindingView) {
    setBusyId(binding.id);
    try {
      const result = await regenerateWebhookSecretAction(binding.id);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setReveal({
        repo: binding.repoFullName,
        url: binding.webhookUrl,
        secret: result.secret,
        previousActiveUntil: result.previousActiveUntil,
      });
      router.refresh();
    } catch {
      toast.error(NETWORK_ERROR);
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevokePrevious(binding: RepoBindingView) {
    setBusyId(binding.id);
    try {
      const result = await revokePreviousSecretAction(binding.id);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success("The old secret is no longer accepted.");
      router.refresh();
    } catch {
      toast.error(NETWORK_ERROR);
    } finally {
      setBusyId(null);
    }
  }

  // True when the change was saved; the row puts the switch back when it was not.
  async function handleToggleAuto(
    binding: RepoBindingView,
    next: boolean
  ): Promise<boolean> {
    try {
      const result = await setAutoStatusAction(binding.id, next);
      if ("error" in result) {
        toast.error(result.error);
        return false;
      }
      router.refresh();
      return true;
    } catch {
      toast.error(NETWORK_ERROR);
      return false;
    }
  }

  function openRemove(binding: RepoBindingView) {
    setRemoveTarget(binding);
    setRemoveOpen(true);
  }

  function closeRemove() {
    if (!removing) {
      setRemoveOpen(false);
    }
  }

  async function handleRemove() {
    if (!removeTarget) {
      return;
    }
    setRemoving(true);
    try {
      const result = await removeRepositoryAction(removeTarget.id);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success("Repository removed.");
      setRemoveOpen(false);
      router.refresh();
    } catch {
      toast.error(NETWORK_ERROR);
    } finally {
      setRemoving(false);
    }
  }

  const revealGrace = reveal?.previousActiveUntil
    ? formatAgentTime(reveal.previousActiveUntil, serverNow, timeZone).title
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h2 className="font-semibold text-lg">GitHub</h2>
          <p className="max-w-prose text-base-content/60 text-sm">
            Connect repositories to link their pull requests and branches to
            cards.
          </p>
        </div>
        {atLimit ? (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                {/* aria-disabled, not disabled: a disabled button gets no
                    pointer or focus events, so the tooltip would never show. */}
                <Button
                  aria-disabled="true"
                  className="shrink-0 cursor-not-allowed self-start opacity-50"
                >
                  <PlusIcon className="size-4" />
                  Connect repository
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                <p>{AT_LIMIT}</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : (
          <Button className="shrink-0 self-start" onClick={openConnect}>
            <PlusIcon className="size-4" />
            Connect repository
          </Button>
        )}
      </div>

      {!cardKeyPrefix && (
        <p className="rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-base-content/80 text-sm">
          No card key prefix is set, so no pull request or branch can match a
          card.{" "}
          <Link
            className="rounded-sm font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100"
            href={`/${workspaceId}/settings/general`}
          >
            Set a card key prefix
          </Link>
          .
        </p>
      )}

      <Card className="py-0">
        <CardContent className="p-0">
          {bindings.length > 0 ? (
            <ul className="divide-y divide-base-300">
              {bindings.map((binding) => (
                <RepoRow
                  binding={binding}
                  busy={busyId === binding.id}
                  key={binding.id}
                  now={serverNow}
                  onRegenerate={handleRegenerate}
                  onRemove={openRemove}
                  onRevokePrevious={handleRevokePrevious}
                  onToggleAuto={handleToggleAuto}
                />
              ))}
            </ul>
          ) : (
            <p className="px-6 py-10 text-center text-base-content/60 text-sm">
              No repositories connected. Connect one to link its pull requests
              and branches to cards.
            </p>
          )}
        </CardContent>
      </Card>

      <p className="text-base-content/60 text-xs">
        Repository renamed? Remove and connect it again.
      </p>

      <Dialog
        onOpenChange={(next) => {
          if (!next) {
            closeConnect();
          }
        }}
        open={connectOpen}
      >
        <DialogContent className="sm:max-w-md">
          <form className="space-y-4" onSubmit={handleConnect}>
            <DialogHeader>
              <DialogTitle>Connect repository</DialogTitle>
              <DialogDescription>
                You get a webhook secret next. Paste it into GitHub to start
                receiving events.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor={repoInputId}>Repository</Label>
              <Input
                aria-describedby={connectError ? repoErrorId : undefined}
                aria-invalid={connectError ? true : undefined}
                autoComplete="off"
                id={repoInputId}
                onChange={(e) => {
                  setRepoInput(e.target.value);
                  setConnectError(null);
                }}
                placeholder="owner/name"
                spellCheck={false}
                value={repoInput}
              />
              {connectError ? (
                <p className="text-error text-xs" id={repoErrorId} role="alert">
                  {connectError}
                </p>
              ) : (
                <p className="text-base-content/60 text-xs">
                  For example acme/web. A github.com link works too.
                </p>
              )}
            </div>
            <DialogFooter>
              <Button
                disabled={connecting}
                onClick={closeConnect}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <Button
                disabled={connecting || repoInput.trim() === ""}
                type="submit"
              >
                {connecting && <Spinner className="size-4" />}
                Connect repository
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* One-time reveal. Escape, a click outside and the X are ignored: only
          the button closes it, so the secret is not lost by accident. */}
      <Dialog
        onOpenChange={() => {
          // Every dismissal path is ignored; see the button below.
        }}
        open={reveal !== null}
      >
        <DialogContent
          className="sm:max-w-lg"
          onEscapeKeyDown={(event) => event.preventDefault()}
          showCloseButton={false}
        >
          <DialogHeader>
            <DialogTitle>Webhook secret</DialogTitle>
            <DialogDescription>
              Copy it now: you won't see it again. In GitHub open Settings →
              Webhooks → Add webhook, paste the Payload URL and this secret,
              choose Content type application/json, and select the events Pull
              requests and Branch or tag creation.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {reveal && (
              <p className="break-all font-semibold text-sm">{reveal.repo}</p>
            )}
            <RevealField
              copyLabel="Copy payload URL"
              label="Payload URL"
              value={reveal?.url ?? ""}
            />
            <RevealField
              copyLabel="Copy secret"
              label="Secret"
              value={reveal?.secret ?? ""}
            />
            {revealGrace && (
              <p className="rounded-md bg-warning/10 px-3 py-2 text-base-content/80 text-xs">
                The old secret keeps working until {revealGrace}, so you can
                switch GitHub over without missing a delivery.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button onClick={() => setReveal(null)} type="button">
              I've copied it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        onOpenChange={(next) => {
          if (!next) {
            closeRemove();
          }
        }}
        open={removeOpen}
      >
        <DialogContent className="text-center sm:max-w-sm">
          <div className="flex flex-col items-center gap-3 pt-2">
            <div className="flex size-12 items-center justify-center rounded-full bg-error/10">
              <TrashIcon className="size-6 text-error" weight="fill" />
            </div>
            <div className="space-y-1">
              <DialogTitle className="font-bold text-base leading-snug">
                Remove this repository?
              </DialogTitle>
              <p className="break-all font-medium text-sm">
                {removeTarget?.repoFullName}
              </p>
              <DialogDescription>
                Its webhook will stop working. Links already on cards stay.
              </DialogDescription>
            </div>
          </div>
          <div className="mt-2 flex gap-2">
            <Button
              className="flex-1"
              disabled={removing}
              onClick={closeRemove}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              className="flex-1"
              disabled={removing}
              onClick={handleRemove}
              type="button"
              variant="destructive"
            >
              {removing && <Spinner className="size-4" />}
              Remove
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
