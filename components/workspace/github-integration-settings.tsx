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
import { Fragment, useEffect, useId, useRef, useState } from "react";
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

// The pale destructive variant measured 3.8:1 to 4.1:1 for its 12px text. Error
// text on the surface (4.8:1 or more) with an outline passes.
const REMOVE_BUTTON =
  "border-error/50 text-error hover:border-error hover:bg-error/10 hover:text-error";

// The one-time secret. It lives in this component's state only while the
// dialog is open and is dropped when the dialog is dismissed.
interface Reveal {
  /** ISO time the previous secret keeps working until, after a regenerate. */
  previousActiveUntil: string | null;
  repo: string;
  secret: string;
  url: string;
}

type RowAction = "regenerate" | "revoke";

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success("Copied");
  } catch {
    toast.error("Could not copy. Select the text and copy it manually.");
  }
}

// Text that may break after a slash, so a long repository name or URL splits
// at a path boundary and not in the middle of a word.
function Breakable({ text }: { text: string }) {
  const parts = text.split("/");
  return (
    <>
      {parts.map((part, index) => (
        // The text is fixed for the life of the row, so the index is a stable key.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <Fragment key={index}>
          {index > 0 && (
            <>
              /<wbr />
            </>
          )}
          {part}
        </Fragment>
      ))}
    </>
  );
}

// A value shown in full (it wraps instead of scrolling, so none of it is cut
// off on a narrow screen) with a copy button. Clicking it selects all of it.
function RevealField({
  label,
  value,
  copyLabel,
  autoFocus = false,
  breakAtSlash = false,
}: {
  label: string;
  value: string;
  copyLabel: string;
  /** First focus when the dialog opens (the secret is what must be copied). */
  autoFocus?: boolean;
  breakAtSlash?: boolean;
}) {
  return (
    <div className="space-y-2">
      <p className="font-semibold text-xs uppercase tracking-wide">{label}</p>
      <div className="flex items-start gap-2">
        <code
          className={`min-w-0 flex-1 select-all whitespace-pre-wrap rounded-md border border-base-300 bg-base-200 px-3 py-2 font-mono text-xs ${
            breakAtSlash ? "break-words" : "break-all"
          }`}
        >
          {breakAtSlash ? <Breakable text={value} /> : value}
        </code>
        <Button
          aria-label={copyLabel}
          data-autofocus={autoFocus ? "" : undefined}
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
  /** The action in flight on this row, if any. */
  busy: RowAction | null;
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

  // Another admin (or a refresh) can change the saved value.
  useEffect(() => {
    setAuto(binding.autoStatus);
  }, [binding.autoStatus]);

  const lastDelivery = binding.lastDeliveryAt
    ? formatAgentTime(binding.lastDeliveryAt, now, timeZone)
    : null;
  const graceUntil = binding.previousSecretActiveUntil
    ? formatAgentTime(binding.previousSecretActiveUntil, now, timeZone).title
    : null;

  // Buttons are never `disabled` while busy: a disabled button drops keyboard
  // focus. A click while busy is ignored and the button says so with aria-busy.
  async function handleToggle(next: boolean) {
    if (toggling) {
      return;
    }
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
          <div className="flex items-start gap-2">
            <GithubLogoIcon className="mt-1 size-4 shrink-0 text-base-content/60" />
            <a
              className="-my-2 min-w-0 break-words rounded-sm py-2 font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100"
              href={`https://github.com/${binding.repoFullName}`}
              rel="noreferrer"
              target="_blank"
            >
              <Breakable text={binding.repoFullName} />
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
          aria-busy={busy !== null}
          aria-label={`Remove ${binding.repoFullName}`}
          className={`shrink-0 ${REMOVE_BUTTON}`}
          onClick={() => !busy && onRemove(binding)}
          size="sm"
          type="button"
          variant="outline"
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
          aria-busy={toggling}
          aria-labelledby={autoLabelId}
          checked={auto}
          onCheckedChange={handleToggle}
        />
      </div>

      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-base-content/60 text-xs">Payload URL</p>
          <code className="block break-words font-mono text-xs">
            <Breakable text={binding.webhookUrl} />
          </code>
        </div>
        <Button
          aria-label={`Copy payload URL for ${binding.repoFullName}`}
          className="-my-1"
          onClick={() => copyText(binding.webhookUrl)}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <CopyIcon className="size-4" />
        </Button>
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
          aria-busy={busy === "regenerate"}
          aria-label={`Regenerate secret for ${binding.repoFullName}`}
          data-regenerate-for={binding.id}
          onClick={() => !busy && onRegenerate(binding)}
          size="sm"
          type="button"
          variant="outline"
        >
          {busy === "regenerate" && <Spinner className="size-3" />}
          Regenerate secret
        </Button>
        {binding.previousSecretActiveUntil && (
          <Button
            aria-busy={busy === "revoke"}
            aria-label={`Stop accepting the old secret for ${binding.repoFullName}`}
            onClick={() => !busy && onRevokePrevious(binding)}
            size="sm"
            type="button"
            variant="outline"
          >
            {busy === "revoke" && <Spinner className="size-3" />}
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
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Connect dialog.
  const [connectOpen, setConnectOpen] = useState(false);
  const [repoInput, setRepoInput] = useState("");
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const repoInputId = useId();
  const repoErrorId = useId();

  // One-time secret.
  const [reveal, setReveal] = useState<Reveal | null>(null);

  // The action in flight (regenerate or revoke), and the row it belongs to.
  const [busy, setBusy] = useState<{
    id: string;
    action: RowAction;
  } | null>(null);

  // Remove confirmation. `removeTarget` stays set while the dialog fades out so
  // its text doesn't blank.
  const [removeTarget, setRemoveTarget] = useState<RepoBindingView | null>(
    null
  );
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removing, setRemoving] = useState(false);

  // The dialog's focus trap puts first focus on the first control; the secret
  // is what has to be copied, so its copy button takes focus once the dialog is
  // up.
  const revealOpen = reveal !== null;
  useEffect(() => {
    if (!revealOpen) {
      return;
    }
    const timer = setTimeout(() => {
      document.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, [revealOpen]);

  // The button that opened an action can unmount with it (Stop accepting, a
  // removed row), which would drop focus to the page. Focus goes to the row's
  // Regenerate button, or the heading when the row is gone.
  function focusRowRegenerate(id: string) {
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-regenerate-for="${CSS.escape(id)}"]`)
        ?.focus();
    });
  }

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
      // The server may have saved the repository before the answer was lost, so
      // the row is shown (its secret can be regenerated) and not left unseen.
      setConnectError(NETWORK_ERROR);
      router.refresh();
    } finally {
      setConnecting(false);
    }
  }

  async function handleRegenerate(binding: RepoBindingView) {
    setBusy({ id: binding.id, action: "regenerate" });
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
      setBusy(null);
    }
  }

  async function handleRevokePrevious(binding: RepoBindingView) {
    setBusy({ id: binding.id, action: "revoke" });
    try {
      const result = await revokePreviousSecretAction(binding.id);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success("The old secret is no longer accepted.");
      focusRowRegenerate(binding.id);
      router.refresh();
    } catch {
      toast.error(NETWORK_ERROR);
    } finally {
      setBusy(null);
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
      // After the dialog has closed and returned focus to the row that is gone.
      setTimeout(() => headingRef.current?.focus(), 250);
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
          <h2
            className="font-semibold text-lg outline-none"
            ref={headingRef}
            tabIndex={-1}
          >
            GitHub
          </h2>
          <p className="max-w-prose text-base-content/60 text-sm">
            Connect repositories to link their pull requests and branches to
            cards.
          </p>
          <p className="text-base-content/60 text-xs">
            {bindings.length} of {MAX_REPOSITORIES_PER_WORKSPACE} repositories
            connected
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
                  busy={busy?.id === binding.id ? busy.action : null}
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
              <p className="break-words font-semibold text-sm">
                <Breakable text={reveal.repo} />
              </p>
            )}
            <RevealField
              breakAtSlash
              copyLabel="Copy payload URL"
              label="Payload URL"
              value={reveal?.url ?? ""}
            />
            <RevealField
              autoFocus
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
              <p className="break-words font-medium text-sm">
                {removeTarget && <Breakable text={removeTarget.repoFullName} />}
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
              className="flex-1 bg-error text-error-content hover:bg-error/90"
              disabled={removing}
              onClick={handleRemove}
              type="button"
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
