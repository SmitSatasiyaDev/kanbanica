"use server";

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import type { CardTemplateView } from "@/lib/card-templates";
import { webActor } from "@/lib/services/actor";
import {
  deleteCardTemplate,
  listCardTemplates,
  saveCardTemplate,
} from "@/lib/services/card-template-service";
import type { TaskType } from "@/lib/task-types";

// The web side of card templates. Each action only builds the web actor and
// hands the input to the card template service, which holds every permission
// and validation rule (and refuses anything but a web actor on a write).

async function actorFromSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  return session ? webActor(session) : null;
}

export async function listCardTemplatesAction(
  where: { projectId: string } | { workspaceId: string }
): Promise<{ ok: true; templates: CardTemplateView[] } | { error: string }> {
  const actor = await actorFromSession();
  if (!actor) {
    return { error: "Unauthorized" };
  }
  return listCardTemplates(actor, where);
}

export async function saveCardTemplateAction(input: {
  workspaceId: string;
  projectId: string | null;
  type: TaskType;
  name: string;
  body: unknown;
  requiredSections: string[];
  requiredFields: string[];
  enforce: boolean;
}): Promise<{ ok: true; template: CardTemplateView } | { error: string }> {
  const actor = await actorFromSession();
  if (!actor) {
    return { error: "Unauthorized" };
  }
  return saveCardTemplate(actor, input);
}

export async function deleteCardTemplateAction(
  templateId: string
): Promise<{ ok: true } | { error: string }> {
  const actor = await actorFromSession();
  if (!actor) {
    return { error: "Unauthorized" };
  }
  return deleteCardTemplate(actor, templateId);
}
