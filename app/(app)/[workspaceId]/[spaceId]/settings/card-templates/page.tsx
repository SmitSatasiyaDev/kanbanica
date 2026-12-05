import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { CardTemplatesSettings } from "@/components/space/card-templates-settings";
import { auth } from "@/lib/auth";
import { requireSpaceSettingsPage } from "@/lib/page-guards";
import { spaceSettingsTitle } from "@/lib/page-metadata";
import { webActor } from "@/lib/services/actor";
import { listCardTemplates } from "@/lib/services/card-template-service";
import { queryFieldDefinitions } from "@/lib/services/custom-field-service";

interface PageProps {
  params: Promise<{ workspaceId: string; spaceId: string }>;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { spaceId, workspaceId } = await params;
  const title = await spaceSettingsTitle(workspaceId, spaceId);
  return { title: title ?? "Project Settings" };
}

export default async function CardTemplatesSettingsPage({ params }: PageProps) {
  const { workspaceId, spaceId } = await params;
  await requireSpaceSettingsPage(workspaceId, spaceId);

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login");
  }

  // A project template can require a workspace-wide or this project's field.
  const [result, fields] = await Promise.all([
    listCardTemplates(webActor(session), { projectId: spaceId }),
    queryFieldDefinitions(workspaceId, spaceId, null),
  ]);
  if ("error" in result) {
    notFound();
  }

  return (
    <CardTemplatesSettings
      customFields={fields.map((field) => ({ id: field.id, name: field.name }))}
      initialTemplates={result.templates}
      spaceId={spaceId}
      workspaceId={workspaceId}
    />
  );
}
