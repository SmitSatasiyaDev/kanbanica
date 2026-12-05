"use server";

import { headers } from "next/headers";
import { z } from "zod";
import type { AgentErrorCode, AgentSummary } from "@/lib/agents";
import {
  AGENT_GRANT_LEVELS,
  AGENT_NAME_MAX_LENGTH,
  AgentError,
  createAgent,
  deleteAgent,
  getAgentImage,
  issueAgentToken,
  listAgents,
  revokeAgentToken,
  updateAgent,
} from "@/lib/agents";
import { audit } from "@/lib/audit";
import { auth } from "@/lib/auth";
import { isMcpEnabled } from "@/lib/integration-settings";
import { getWorkspaceMembership } from "@/lib/permissions";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import { storage } from "@/lib/storage";
import { TOKEN_SCOPES } from "@/lib/token-scopes";

// Workspace agents (Workspace Settings -> Agents). Only workspace Owners and
// Admins may use these. The plain token is returned by create and regenerate
// once and is never logged, audited or stored.

const idSchema = z.string().min(1).max(100);
const expirySchema = z
  .union([z.literal(30), z.literal(90), z.literal(365)])
  .nullable();
const grantsSchema = z
  .array(
    z.object({
      spaceId: idSchema,
      level: z.enum(AGENT_GRANT_LEVELS),
    })
  )
  .max(500);
const nameSchema = z.string().trim().min(1).max(AGENT_NAME_MAX_LENGTH);
const scopeSchema = z.enum(TOKEN_SCOPES);

const createSchema = z.object({
  workspaceId: idSchema,
  name: nameSchema,
  scope: scopeSchema,
  grants: grantsSchema,
  expiresInDays: expirySchema,
});
const updateSchema = z.object({
  workspaceId: idSchema,
  agentId: idSchema,
  name: nameSchema.optional(),
  scope: scopeSchema.optional(),
  grants: grantsSchema.optional(),
});
const regenerateSchema = z.object({
  workspaceId: idSchema,
  agentId: idSchema,
  expiresInDays: expirySchema,
});
const agentIdsSchema = z.object({ workspaceId: idSchema, agentId: idSchema });

const ERROR_MESSAGES = {
  unauthorized: "Unauthorized",
  invalid: "Please check the agent details and try again.",
  disabled: "API access is turned off for this platform.",
  notAdmin: "Only workspace Owners and Admins can manage agents.",
  failed: "Something went wrong. Please try again.",
} as const;

const AGENT_ERROR_MESSAGES: Record<AgentErrorCode, string> = {
  NOT_FOUND: "Agent not found.",
  NAME_TAKEN: "An agent with this name already exists in this workspace.",
  LIMIT_REACHED: "This workspace already has 25 agents. Delete one first.",
  INVALID_GRANT: "Pick projects from this workspace.",
  OWNER_NOT_ELIGIBLE:
    "You need to be an active member of this workspace, not a guest.",
};

type Caller = { id: string; email: string };

// Session, then the platform switch. Returns the caller or an error result.
async function requireCaller(): Promise<Caller | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: ERROR_MESSAGES.unauthorized };
  }
  if (!(await isMcpEnabled())) {
    return { error: ERROR_MESSAGES.disabled };
  }
  return { id: session.user.id, email: session.user.email };
}

async function isWorkspaceAdmin(userId: string, workspaceId: string) {
  const membership = await getWorkspaceMembership(userId, workspaceId);
  return membership?.role === "OWNER" || membership?.role === "ADMIN";
}

function toError(error: unknown): { error: string } {
  if (error instanceof AgentError) {
    return { error: AGENT_ERROR_MESSAGES[error.code] };
  }
  console.error("[agent] action failed", error);
  return { error: ERROR_MESSAGES.failed };
}

function refreshAgents(workspaceId: string) {
  return refreshWorkspace(workspaceId, [`/${workspaceId}/settings/agents`]);
}

export async function listWorkspaceAgents(
  workspaceId: string
): Promise<{ agents: AgentSummary[] } | { error: string }> {
  const caller = await requireCaller();
  if ("error" in caller) {
    return caller;
  }
  const parsed = idSchema.safeParse(workspaceId);
  if (!parsed.success) {
    return { error: ERROR_MESSAGES.invalid };
  }
  if (!(await isWorkspaceAdmin(caller.id, parsed.data))) {
    return { error: ERROR_MESSAGES.notAdmin };
  }
  try {
    return { agents: await listAgents(parsed.data) };
  } catch (error) {
    return toError(error);
  }
}

export async function createWorkspaceAgent(
  input: unknown
): Promise<
  { agentId: string; token: string; prefix: string } | { error: string }
> {
  const caller = await requireCaller();
  if ("error" in caller) {
    return caller;
  }
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    return { error: ERROR_MESSAGES.invalid };
  }
  const { data } = parsed;
  if (!(await isWorkspaceAdmin(caller.id, data.workspaceId))) {
    return { error: ERROR_MESSAGES.notAdmin };
  }

  try {
    const { agentId, token, tokenPrefix } = await createAgent({
      ...data,
      ownerUserId: caller.id,
    });
    await audit({
      action: "agent.created",
      actorEmail: caller.email,
      actorId: caller.id,
      description: `Created agent "${data.name}"`,
      entityId: agentId,
      entityType: "agent",
      // Never include the token or its hash.
      metadata: {
        workspaceId: data.workspaceId,
        name: data.name,
        scope: data.scope,
        grantCount: data.grants.length,
      },
    });
    await refreshAgents(data.workspaceId);
    return { agentId, token, prefix: tokenPrefix };
  } catch (error) {
    return toError(error);
  }
}

export async function updateWorkspaceAgent(
  input: unknown
): Promise<{ ok: true } | { error: string }> {
  const caller = await requireCaller();
  if ("error" in caller) {
    return caller;
  }
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) {
    return { error: ERROR_MESSAGES.invalid };
  }
  const { data } = parsed;
  if (!(await isWorkspaceAdmin(caller.id, data.workspaceId))) {
    return { error: ERROR_MESSAGES.notAdmin };
  }

  try {
    const { previousName, ...info } = await updateAgent(data);
    await audit({
      action: "agent.updated",
      actorEmail: caller.email,
      actorId: caller.id,
      description: `Updated agent "${info.name}"`,
      entityId: data.agentId,
      entityType: "agent",
      metadata: { workspaceId: data.workspaceId, previousName, ...info },
    });
    await refreshAgents(data.workspaceId);
    return { ok: true };
  } catch (error) {
    return toError(error);
  }
}

export async function regenerateAgentToken(
  input: unknown
): Promise<{ token: string; prefix: string } | { error: string }> {
  const caller = await requireCaller();
  if ("error" in caller) {
    return caller;
  }
  const parsed = regenerateSchema.safeParse(input);
  if (!parsed.success) {
    return { error: ERROR_MESSAGES.invalid };
  }
  const { data } = parsed;
  if (!(await isWorkspaceAdmin(caller.id, data.workspaceId))) {
    return { error: ERROR_MESSAGES.notAdmin };
  }

  try {
    // The caller becomes the agent's owner ("on behalf of").
    const { token, tokenPrefix, ...info } = await issueAgentToken({
      ...data,
      ownerUserId: caller.id,
    });
    await audit({
      action: "agent.token_issued",
      actorEmail: caller.email,
      actorId: caller.id,
      description: `Issued a new token for agent "${info.name}"`,
      entityId: data.agentId,
      entityType: "agent",
      // `info` is the agent's name, scope and grant count; never the token.
      metadata: { workspaceId: data.workspaceId, ...info },
    });
    await refreshAgents(data.workspaceId);
    return { token, prefix: tokenPrefix };
  } catch (error) {
    return toError(error);
  }
}

export async function revokeWorkspaceAgentToken(
  input: unknown
): Promise<{ ok: true } | { error: string }> {
  const caller = await requireCaller();
  if ("error" in caller) {
    return caller;
  }
  const parsed = agentIdsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: ERROR_MESSAGES.invalid };
  }
  const { data } = parsed;
  if (!(await isWorkspaceAdmin(caller.id, data.workspaceId))) {
    return { error: ERROR_MESSAGES.notAdmin };
  }

  try {
    const info = await revokeAgentToken(data.workspaceId, data.agentId);
    await audit({
      action: "agent.token_revoked",
      actorEmail: caller.email,
      actorId: caller.id,
      description: `Revoked the token of agent "${info.name}"`,
      entityId: data.agentId,
      entityType: "agent",
      metadata: { workspaceId: data.workspaceId, ...info },
    });
    await refreshAgents(data.workspaceId);
    return { ok: true };
  } catch (error) {
    return toError(error);
  }
}

export async function deleteWorkspaceAgent(
  input: unknown
): Promise<{ ok: true } | { error: string }> {
  const caller = await requireCaller();
  if ("error" in caller) {
    return caller;
  }
  const parsed = agentIdsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: ERROR_MESSAGES.invalid };
  }
  const { data } = parsed;
  if (!(await isWorkspaceAdmin(caller.id, data.workspaceId))) {
    return { error: ERROR_MESSAGES.notAdmin };
  }

  try {
    // Delete the stored avatar first: once the row is gone the key is lost.
    // A storage failure is non-fatal.
    const image = await getAgentImage(data.workspaceId, data.agentId);
    if (image) {
      try {
        await storage.delete(image);
      } catch (error) {
        console.error("[agent] failed to delete avatar file", error);
      }
    }
    const info = await deleteAgent(data.workspaceId, data.agentId);
    await audit({
      action: "agent.deleted",
      actorEmail: caller.email,
      actorId: caller.id,
      description: `Deleted agent "${info.name}"`,
      entityId: data.agentId,
      entityType: "agent",
      metadata: { workspaceId: data.workspaceId, ...info },
    });
    await refreshAgents(data.workspaceId);
    return { ok: true };
  } catch (error) {
    return toError(error);
  }
}
