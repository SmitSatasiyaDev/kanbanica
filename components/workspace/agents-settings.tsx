"use client";

import {
  DotsThreeIcon,
  PlusIcon,
  ProhibitIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  deleteWorkspaceAgent,
  regenerateAgentToken,
  revokeWorkspaceAgentToken,
} from "@/app/actions/agent";
import { UserAvatar } from "@/components/common/user-avatar";
import { TokenRevealDialog } from "@/components/profile/token-reveal-dialog";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { TOKEN_SCOPE_LABELS } from "@/lib/token-scopes";
import { formatDateTime } from "@/lib/utils";
import type { AgentProject, AgentRow, CreatedAgent } from "./agent-form-dialog";
import { AgentFormDialog, EXPIRY_OPTIONS, NEVER } from "./agent-form-dialog";
import { agentServerName } from "./agent-server-name";

export type { AgentProject, AgentRow } from "./agent-form-dialog";

// A re-issued token defaults to the same expiry as a new agent's.
const DEFAULT_EXPIRY = "90";
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

type ConfirmKind = "issue" | "revoke" | "delete";

interface Confirm {
  agentId: string;
  kind: ConfirmKind;
  name: string;
}

interface Props {
  agents: AgentRow[];
  appUrl: string;
  maxAgents: number;
  projects: AgentProject[];
  workspaceId: string;
}

// Relative for the last day, a date after that (the full time is in the title).
function formatLastUsed(iso: string) {
  const age = Date.now() - new Date(iso).getTime();
  if (age < MINUTE_MS) {
    return "just now";
  }
  if (age < HOUR_MS) {
    return `${Math.floor(age / MINUTE_MS)} min ago`;
  }
  if (age < DAY_MS) {
    return `${Math.floor(age / HOUR_MS)} h ago`;
  }
  return new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(
    new Date(iso)
  );
}

function TokenStatus({ token }: { token: AgentRow["token"] }) {
  if (!token) {
    return <span className="text-base-content/60">No token</span>;
  }
  if (token.expiresAt && new Date(token.expiresAt).getTime() <= Date.now()) {
    return (
      <span className="text-warning" title={formatDateTime(token.expiresAt)}>
        Expired
      </span>
    );
  }
  if (!token.lastUsedAt) {
    return <span className="text-base-content/60">Never used</span>;
  }
  return (
    <span suppressHydrationWarning title={formatDateTime(token.lastUsedAt)}>
      Active · last used {formatLastUsed(token.lastUsedAt)}
    </span>
  );
}

function accessLabel(agent: AgentRow) {
  return TOKEN_SCOPE_LABELS[agent.scope];
}

// Counts only grants on projects still listed (archived ones are hidden).
function projectCountLabel(agent: AgentRow, projects: AgentProject[]) {
  const count = agent.grants.filter((grant) =>
    projects.some((project) => project.id === grant.spaceId)
  ).length;
  if (count === 0) {
    return "No projects";
  }
  return count === 1 ? "1 project" : `${count} projects`;
}

function AgentActionsMenu({
  agent,
  onConfirm,
  onEdit,
}: {
  agent: AgentRow;
  onConfirm: (kind: ConfirmKind, agent: AgentRow) => void;
  onEdit: (agent: AgentRow) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={`Actions for ${agent.name}`}
          size="icon"
          variant="ghost"
        >
          <DotsThreeIcon className="size-4" weight="bold" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={() => onEdit(agent)}>Edit</DropdownMenuItem>
        <DropdownMenuItem onClick={() => onConfirm("issue", agent)}>
          Issue new token
        </DropdownMenuItem>
        {agent.token && (
          <DropdownMenuItem onClick={() => onConfirm("revoke", agent)}>
            Revoke token
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => onConfirm("delete", agent)}
          variant="destructive"
        >
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AgentsSettings({
  agents,
  appUrl,
  maxAgents,
  projects,
  workspaceId,
}: Props) {
  const router = useRouter();
  const atLimit = agents.length >= maxAgents;

  // The edited agent is looked up by id, so the form always opens on fresh data.
  const [form, setForm] = useState<{ open: boolean; agentId: string | null }>({
    open: false,
    agentId: null,
  });
  const editingAgent = form.agentId
    ? (agents.find((a) => a.id === form.agentId) ?? null)
    : null;

  // The plain token lives only here and is dropped when the dialog is dismissed.
  const [reveal, setReveal] = useState<CreatedAgent | null>(null);

  // `confirm` stays set while the dialog fades out, so its text doesn't blank.
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issueExpiry, setIssueExpiry] = useState(DEFAULT_EXPIRY);

  function openCreate() {
    setForm({ open: true, agentId: null });
  }

  function openEdit(agent: AgentRow) {
    setForm({ open: true, agentId: agent.id });
  }

  function openConfirm(kind: ConfirmKind, agent: AgentRow) {
    setConfirm({ kind, agentId: agent.id, name: agent.name });
    setIssueExpiry(DEFAULT_EXPIRY);
    setConfirmOpen(true);
  }

  function closeConfirm() {
    if (!busy) {
      setConfirmOpen(false);
    }
  }

  async function runConfirm() {
    if (!confirm) {
      return;
    }
    const { kind, agentId, name } = confirm;
    setBusy(true);
    try {
      if (kind === "issue") {
        const result = await regenerateAgentToken({
          workspaceId,
          agentId,
          expiresInDays: issueExpiry === NEVER ? null : Number(issueExpiry),
        });
        if ("error" in result) {
          toast.error(result.error);
          return;
        }
        setConfirmOpen(false);
        setReveal({ name, token: result.token });
      } else {
        const result =
          kind === "revoke"
            ? await revokeWorkspaceAgentToken({ workspaceId, agentId })
            : await deleteWorkspaceAgent({ workspaceId, agentId });
        if ("error" in result) {
          toast.error(result.error);
          return;
        }
        toast.success(kind === "revoke" ? "Token revoked" : "Agent deleted");
        setConfirmOpen(false);
      }
      router.refresh();
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h2 className="font-semibold text-lg">Agents</h2>
          <p className="max-w-prose text-base-content/60 text-sm">
            Agents work through MCP under their own name and avatar. Each one
            acts for the admin who issued its token and can only reach the
            projects you grant.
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
                  New agent
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                <p>This workspace has {maxAgents} agents.</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : (
          <Button className="shrink-0 self-start" onClick={openCreate}>
            <PlusIcon className="size-4" />
            New agent
          </Button>
        )}
      </div>

      <Card className="py-0">
        <CardContent className="p-0">
          {agents.length > 0 ? (
            <>
              {/* Below `sm` a six-column table scrolls sideways and hides
                  Access, Token and the actions, so each agent is a card. */}
              <ul className="divide-y divide-base-300 sm:hidden">
                {agents.map((agent) => (
                  <li className="space-y-3 p-4" key={agent.id}>
                    <div className="flex items-center gap-3">
                      <UserAvatar
                        image={agent.image}
                        name={agent.name}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <p
                          className="line-clamp-2 break-words font-semibold"
                          title={agent.name}
                        >
                          {agent.name}
                        </p>
                        <p className="truncate text-base-content/60 text-xs">
                          for {agent.ownerName ?? "Deleted User"}
                        </p>
                      </div>
                      <AgentActionsMenu
                        agent={agent}
                        onConfirm={openConfirm}
                        onEdit={openEdit}
                      />
                    </div>
                    <dl className="grid grid-cols-[4rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
                      <dt className="text-base-content/60">Access</dt>
                      <dd>
                        {accessLabel(agent)},{" "}
                        {projectCountLabel(agent, projects)}
                      </dd>
                      <dt className="text-base-content/60">Token</dt>
                      <dd>
                        <TokenStatus token={agent.token} />
                      </dd>
                    </dl>
                  </li>
                ))}
              </ul>
              <div className="hidden sm:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="first:pl-4">Agent</TableHead>
                      <TableHead>Access</TableHead>
                      <TableHead>Token</TableHead>
                      <TableHead className="w-12 last:pr-3">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {agents.map((agent) => (
                      <TableRow key={agent.id}>
                        <TableCell className="min-w-[12rem] whitespace-normal first:pl-4">
                          <div className="flex items-center gap-3">
                            <UserAvatar
                              image={agent.image}
                              name={agent.name}
                              size="md"
                            />
                            <div className="min-w-0">
                              <p
                                className="line-clamp-2 break-words font-semibold"
                                title={agent.name}
                              >
                                {agent.name}
                              </p>
                              <p className="truncate text-base-content/60 text-xs">
                                for {agent.ownerName ?? "Deleted User"}
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <p>{accessLabel(agent)}</p>
                          <p className="text-base-content/60 text-xs">
                            {projectCountLabel(agent, projects)}
                          </p>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <TokenStatus token={agent.token} />
                        </TableCell>
                        <TableCell className="text-right last:pr-3">
                          <AgentActionsMenu
                            agent={agent}
                            onConfirm={openConfirm}
                            onEdit={openEdit}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          ) : (
            <p className="px-6 py-10 text-center text-base-content/60 text-sm">
              No agents yet.
            </p>
          )}
        </CardContent>
      </Card>

      <AgentFormDialog
        agent={editingAgent}
        onCreated={setReveal}
        onOpenChange={(open) => setForm((current) => ({ ...current, open }))}
        open={form.open}
        projects={projects}
        workspaceId={workspaceId}
      />

      <TokenRevealDialog
        appUrl={appUrl}
        forAgent
        onDone={() => setReveal(null)}
        open={reveal !== null}
        serverName={agentServerName(reveal?.name ?? "")}
        title={reveal ? `Token for ${reveal.name}` : undefined}
        token={reveal?.token ?? null}
      />

      {/* Issue: not destructive in the data sense, but it cuts the old token
          off, so it asks first. */}
      <Dialog
        onOpenChange={(next) => {
          if (!next) {
            closeConfirm();
          }
        }}
        open={confirmOpen && confirm?.kind === "issue"}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="break-words leading-snug">
              Issue a new token for {confirm?.name}?
            </DialogTitle>
            <DialogDescription>
              The current token stops working now, and the agent will act for
              you from now on.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Token expires</Label>
            <Select onValueChange={setIssueExpiry} value={issueExpiry}>
              <SelectTrigger aria-label="Token expiry" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="p-1.5">
                {EXPIRY_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              disabled={busy}
              onClick={closeConfirm}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button disabled={busy} onClick={runConfirm} type="button">
              {busy && <Spinner className="size-4" />}
              Issue token
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke and delete share the standard confirmation layout. */}
      <Dialog
        onOpenChange={(next) => {
          if (!next) {
            closeConfirm();
          }
        }}
        open={confirmOpen && confirm?.kind !== "issue"}
      >
        <DialogContent className="text-center sm:max-w-sm">
          <div className="flex flex-col items-center gap-3 pt-2">
            <div className="flex size-12 items-center justify-center rounded-full bg-error/10">
              {confirm?.kind === "revoke" ? (
                <ProhibitIcon className="size-6 text-error" weight="bold" />
              ) : (
                <TrashIcon className="size-6 text-error" weight="fill" />
              )}
            </div>
            <div>
              <DialogTitle className="break-words font-bold text-base leading-snug">
                {confirm?.kind === "revoke"
                  ? `Revoke ${confirm.name}'s token?`
                  : `Delete ${confirm?.name}?`}
              </DialogTitle>
              <DialogDescription>
                {confirm?.kind === "revoke"
                  ? "The agent stops working until you issue a new token."
                  : "Its token stops working and its past comments and activity will show as Deleted agent. This can't be undone."}
              </DialogDescription>
            </div>
          </div>
          <div className="mt-2 flex gap-2">
            <Button
              className="flex-1"
              disabled={busy}
              onClick={closeConfirm}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              className="flex-1"
              disabled={busy}
              onClick={runConfirm}
              type="button"
              variant="destructive"
            >
              {busy && <Spinner className="size-4" />}
              {confirm?.kind === "revoke" ? "Revoke" : "Delete"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
