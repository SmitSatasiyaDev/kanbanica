"use client";

import type { TemplateField } from "@/components/task/card-template-editor";
import { CardTemplatesManager } from "@/components/task/card-templates-manager";
import type { CardTemplateView } from "@/lib/card-templates";

/** Workspace Settings: the card templates every project starts from. */
export function CardTemplatesSettings({
  workspaceId,
  initialTemplates,
  customFields,
}: {
  workspaceId: string;
  initialTemplates: CardTemplateView[];
  customFields: TemplateField[];
}) {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="font-semibold text-lg">Card templates</h2>
        <p className="max-w-prose text-base-content/60 text-sm">
          Choose what new cards start with in every project, and what they must
          have. A project can set its own template for a type, which replaces
          this one there.
        </p>
      </div>
      <CardTemplatesManager
        customFields={customFields}
        initialTemplates={initialTemplates}
        scope={{ workspaceId, projectId: null }}
      />
    </div>
  );
}
