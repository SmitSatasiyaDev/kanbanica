"use client";

import type { TemplateField } from "@/components/task/card-template-editor";
import { CardTemplatesManager } from "@/components/task/card-templates-manager";
import type { CardTemplateView } from "@/lib/card-templates";

/** Project Settings: the card templates new cards in this project start from. */
export function CardTemplatesSettings({
  workspaceId,
  spaceId,
  initialTemplates,
  customFields,
}: {
  workspaceId: string;
  spaceId: string;
  initialTemplates: CardTemplateView[];
  customFields: TemplateField[];
}) {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="font-semibold text-lg">Card templates</h2>
        <p className="max-w-prose text-base-content/60 text-sm">
          Choose what new cards in this project start with, and what they must
          have. A project template replaces the workspace template of the same
          type.
        </p>
      </div>
      <CardTemplatesManager
        customFields={customFields}
        initialTemplates={initialTemplates}
        scope={{ workspaceId, projectId: spaceId }}
      />
    </div>
  );
}
