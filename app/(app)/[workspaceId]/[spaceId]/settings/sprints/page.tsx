import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { SprintSettingsForm } from "@/components/sprint/sprint-settings-form";
import { space } from "@/db/schema";
import { db } from "@/lib/db";
import { requireSpaceSettingsPage } from "@/lib/page-guards";

interface PageProps {
  params: Promise<{ workspaceId: string; spaceId: string }>;
}

export default async function SprintSettingsPage({ params }: PageProps) {
  const { workspaceId, spaceId } = await params;
  await requireSpaceSettingsPage(workspaceId, spaceId);

  const [s] = await db
    .select({
      sprintStartDay: space.sprintStartDay,
      sprintDefaultDurationWeeks: space.sprintDefaultDurationWeeks,
      sprintNameFormat: space.sprintNameFormat,
      sprintDateFormat: space.sprintDateFormat,
      sprintAutoMarkDone: space.sprintAutoMarkDone,
      sprintAutoCreateNext: space.sprintAutoCreateNext,
      sprintAutoMoveIncomplete: space.sprintAutoMoveIncomplete,
      sprintAutoArchiveAfterN: space.sprintAutoArchiveAfterN,
      name: space.name,
    })
    .from(space)
    .where(and(eq(space.id, spaceId), eq(space.workspaceId, workspaceId)));

  if (!s) {
    notFound();
  }

  return (
    <SprintSettingsForm
      initialSettings={{
        sprintStartDay: s.sprintStartDay,
        sprintDefaultDurationWeeks: s.sprintDefaultDurationWeeks,
        sprintNameFormat: s.sprintNameFormat,
        sprintDateFormat: s.sprintDateFormat,
        sprintAutoMarkDone: s.sprintAutoMarkDone,
        sprintAutoCreateNext: s.sprintAutoCreateNext,
        sprintAutoMoveIncomplete: s.sprintAutoMoveIncomplete,
        sprintAutoArchiveAfterN: s.sprintAutoArchiveAfterN,
      }}
      spaceId={spaceId}
      spaceName={s.name}
      workspaceId={workspaceId}
    />
  );
}
