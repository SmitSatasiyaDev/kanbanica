"use client";

import { LockSimpleIcon } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  createWorkspaceAgent,
  updateWorkspaceAgent,
} from "@/app/actions/agent";
import { AvatarUpload } from "@/components/profile/avatar-upload";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { AGENT_NAME_MAX_LENGTH, type GrantLevel } from "@/lib/agent-constants";
import {
  parseTokenScope,
  TOKEN_SCOPE_HELP,
  TOKEN_SCOPE_LABELS,
  TOKEN_SCOPES,
  type TokenScope,
} from "@/lib/token-scopes";

export interface AgentProject {
  id: string;
  isPrivate: boolean;
  name: string;
}

export interface AgentRow {
  grants: { spaceId: string; level: GrantLevel }[];
  id: string;
  image: string | null;
  name: string;
  ownerName: string | null;
  scope: TokenScope;
  token: { expiresAt: string | null; lastUsedAt: string | null } | null;
}

export interface CreatedAgent {
  name: string;
  token: string;
}

export const NEVER = "never";
const NO_ACCESS = "none";

// Token expiry choices. The agent form and the "Issue new token" dialog share
// them, so both always offer the same set.
export const EXPIRY_OPTIONS = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "365 days" },
  { value: NEVER, label: "Never" },
];

const LEVEL_OPTIONS = [
  { value: NO_ACCESS, label: "No access" },
  { value: "view", label: "View" },
  { value: "edit", label: "Edit" },
  { value: "full_access", label: "Full access" },
];

type LevelChoice = GrantLevel | typeof NO_ACCESS;

interface AgentFormDialogProps {
  /** The agent being edited. Leave it out to create a new one. */
  agent?: AgentRow | null;
  onCreated: (created: CreatedAgent) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  projects: AgentProject[];
  workspaceId: string;
}

export function AgentFormDialog({
  open,
  onOpenChange,
  ...rest
}: AgentFormDialogProps) {
  // The fields mount with the dialog content, so every open starts from the
  // agent's saved values and never from a half-edited earlier session.
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-lg">
        <AgentFormFields {...rest} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function AgentFormFields({
  agent,
  projects,
  workspaceId,
  onCreated,
  onClose,
}: Omit<AgentFormDialogProps, "open" | "onOpenChange"> & {
  onClose: () => void;
}) {
  const router = useRouter();
  const editing = Boolean(agent);
  const [name, setName] = useState(agent?.name ?? "");
  const [scope, setScope] = useState<TokenScope>(agent?.scope ?? "write");
  const [expiry, setExpiry] = useState("90");
  const [levels, setLevels] = useState<Record<string, LevelChoice>>(() => {
    const initial: Record<string, LevelChoice> = {};
    for (const grant of agent?.grants ?? []) {
      initial[grant.spaceId] = grant.level;
    }
    return initial;
  });
  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  function buildGrants() {
    const grants: { spaceId: string; level: GrantLevel }[] = [];
    for (const project of projects) {
      const level = levels[project.id];
      if (level && level !== NO_ACCESS) {
        grants.push({ spaceId: project.id, level });
      }
    }
    // Grants on archived projects aren't listed here. Keep them so saving the
    // form doesn't silently drop access that comes back on unarchive.
    const listed = new Set(projects.map((p) => p.id));
    for (const grant of agent?.grants ?? []) {
      if (!listed.has(grant.spaceId)) {
        grants.push(grant);
      }
    }
    return grants;
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError("Give the agent a name.");
      document.getElementById("agent-name")?.focus();
      return;
    }
    setSaving(true);
    try {
      if (agent) {
        const result = await updateWorkspaceAgent({
          workspaceId,
          agentId: agent.id,
          name: trimmed,
          scope,
          grants: buildGrants(),
        });
        if ("error" in result) {
          toast.error(result.error);
          return;
        }
        toast.success("Agent saved");
        onClose();
        router.refresh();
        return;
      }
      const result = await createWorkspaceAgent({
        workspaceId,
        name: trimmed,
        scope,
        grants: buildGrants(),
        expiresInDays: expiry === NEVER ? null : Number(expiry),
      });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      onClose();
      onCreated({ name: trimmed, token: result.token });
      router.refresh();
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6"
      onSubmit={handleSubmit}
    >
      <DialogHeader>
        <DialogTitle>{editing ? "Edit agent" : "New agent"}</DialogTitle>
        <DialogDescription>
          {editing
            ? "Change what this agent is called and which projects it can reach."
            : "The token is shown once after you create the agent."}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-5">
        {agent && (
          <AvatarUpload
            currentImageKey={agent.image}
            email=""
            label="Avatar"
            name={agent.name}
            uploadUrl={`/api/workspaces/${workspaceId}/agents/${agent.id}/avatar`}
          />
        )}

        <div className="space-y-2">
          <Label htmlFor="agent-name">Name</Label>
          <Input
            aria-describedby={nameError ? "agent-name-error" : undefined}
            aria-invalid={nameError ? true : undefined}
            autoComplete="off"
            id="agent-name"
            maxLength={AGENT_NAME_MAX_LENGTH}
            onChange={(event) => {
              setName(event.target.value);
              setNameError(null);
            }}
            placeholder="Release bot"
            value={name}
          />
          {nameError && (
            <p className="text-error text-xs" id="agent-name-error">
              {nameError}
            </p>
          )}
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Access</Label>
            <Select
              onValueChange={(value) => setScope(parseTokenScope(value))}
              value={scope}
            >
              <SelectTrigger aria-label="Agent access" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="min-w-72 p-1.5">
                {TOKEN_SCOPES.map((option) => (
                  <SelectItem
                    description={TOKEN_SCOPE_HELP[option]}
                    key={option}
                    value={option}
                  >
                    {TOKEN_SCOPE_LABELS[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {!editing && (
            <div className="space-y-2">
              <Label>Token expires</Label>
              <Select onValueChange={setExpiry} value={expiry}>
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
          )}
        </div>

        <fieldset className="min-w-0 space-y-2">
          <legend className="mb-2 font-semibold text-xs uppercase tracking-wide">
            Projects
          </legend>
          {projects.length > 0 ? (
            <ul className="max-h-60 divide-y divide-base-300 overflow-y-auto rounded-xl border border-base-300">
              {projects.map((project) => (
                <li
                  className="flex items-center justify-between gap-3 px-3 py-2"
                  key={project.id}
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-sm">
                    <span className="truncate" title={project.name}>
                      {project.name}
                    </span>
                    {project.isPrivate && (
                      <LockSimpleIcon
                        aria-label="Private project"
                        className="size-3.5 shrink-0 text-base-content/60"
                      />
                    )}
                  </span>
                  <Select
                    onValueChange={(value) =>
                      setLevels((current) => ({
                        ...current,
                        [project.id]: value as LevelChoice,
                      }))
                    }
                    value={levels[project.id] ?? NO_ACCESS}
                  >
                    <SelectTrigger
                      aria-label={`Access to ${project.name}`}
                      className="w-36 shrink-0"
                      size="sm"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent align="end" className="p-1.5">
                      {LEVEL_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-base-300 px-3 py-4 text-base-content/60 text-sm">
              This workspace has no projects yet.
            </p>
          )}
          <p className="text-base-content/60 text-xs">
            An agent never gets more access than the admin it acts for.
          </p>
          <p className="text-base-content/60 text-xs">
            View still allows comments and uploads.
          </p>
        </fieldset>
      </div>

      <DialogFooter>
        <Button
          disabled={saving}
          onClick={onClose}
          type="button"
          variant="outline"
        >
          Cancel
        </Button>
        <Button disabled={saving} type="submit">
          {saving && <Spinner className="size-4" />}
          {editing ? "Save" : "Create agent"}
        </Button>
      </DialogFooter>
    </form>
  );
}
