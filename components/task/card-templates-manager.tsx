"use client";

import * as React from "react";
import { listCardTemplatesAction } from "@/app/actions/card-template";
import type {
  TemplateField,
  TemplateScope,
} from "@/components/task/card-template-editor";
import { CardTemplateEditor } from "@/components/task/card-template-editor";
import { TaskTypeBadge } from "@/components/task/task-type-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { requiredSummary, templateForType } from "@/lib/card-template-ui";
import type { CardTemplateView } from "@/lib/card-templates";
import type { TaskType } from "@/lib/task-types";
import { TASK_TYPE_LABELS, TASK_TYPES } from "@/lib/task-types";

/**
 * One tab per card type, each holding that type's template editor. In a
 * project, a type with no template of its own but a workspace template shows
 * that one (marked "Workspace template") with a button to create the
 * project's own.
 */
export function CardTemplatesManager({
  scope,
  initialTemplates,
  customFields,
}: {
  scope: TemplateScope;
  initialTemplates: CardTemplateView[];
  customFields: TemplateField[];
}) {
  const ownScope = scope.projectId ? "project" : "workspace";
  const [templates, setTemplates] = React.useState(initialTemplates);
  const [active, setActive] = React.useState<TaskType>("task");
  // Editors mount the first time their tab opens, then stay (unsaved edits
  // survive a tab switch).
  const [visited, setVisited] = React.useState<TaskType[]>(["task"]);
  // A type whose "create project template" button was pressed, and a counter
  // that gives an editor a fresh start after a delete or a copy.
  const [copying, setCopying] = React.useState<TaskType[]>([]);
  const [epochs, setEpochs] = React.useState<Record<string, number>>({});
  const [input, setInput] = React.useState<"pointer" | "keyboard">("keyboard");
  const listRef = React.useRef<HTMLDivElement>(null);

  const fieldNames = React.useMemo(
    () => new Map(customFields.map((field) => [field.id, field.name])),
    [customFields]
  );

  function openType(next: string) {
    const type = TASK_TYPES.find((known) => known === next);
    if (!type) {
      return;
    }
    setActive(type);
    setVisited((prev) => (prev.includes(type) ? prev : [...prev, type]));
  }

  function bump(type: TaskType) {
    setEpochs((prev) => ({ ...prev, [type]: (prev[type] ?? 0) + 1 }));
  }

  async function handleSaved(type: TaskType, saved: CardTemplateView | null) {
    if (saved) {
      setCopying((prev) => prev.filter((t) => t !== type));
      setTemplates((prev) => [...prev.filter((t) => t.type !== type), saved]);
      return;
    }
    // After a delete, a project falls back to the workspace template, so ask
    // again for what applies now.
    const where = scope.projectId
      ? { projectId: scope.projectId }
      : { workspaceId: scope.workspaceId };
    const result = await listCardTemplatesAction(where).catch(() => null);
    if (result && "ok" in result) {
      setTemplates(result.templates);
    } else {
      setTemplates((prev) =>
        prev.filter((t) => !(t.type === type && t.scope === ownScope))
      );
    }
    setCopying((prev) => prev.filter((t) => t !== type));
    bump(type);
    // The Delete button that had focus is gone; put focus on the open tab.
    window.setTimeout(() => {
      listRef.current
        ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        ?.focus();
    }, 250);
  }

  return (
    <Tabs onValueChange={openType} value={active}>
      {/* The tab control focuses a tab itself when one is chosen, and the
          browser then counts that as keyboard focus even after a mouse click.
          The wrapper records how the last input came in, so the ring below
          shows for the keyboard only. */}
      <div
        className="min-w-0"
        data-input={input}
        onKeyDownCapture={() => setInput("keyboard")}
        onPointerDownCapture={() => setInput("pointer")}
        ref={listRef}
      >
        <TabsList
          aria-label="Type"
          className="h-auto w-full flex-nowrap justify-start gap-1 overflow-x-auto overflow-y-hidden border-base-300 border-b p-0 pb-1.5 group-data-horizontal/tabs:h-auto"
          variant="line"
        >
          {TASK_TYPES.map((type) => {
            const entry = templateForType(templates, type);
            return (
              <TabsTrigger
                className="h-9 flex-none gap-2 rounded-md border-transparent px-3 py-0 text-sm normal-case tracking-normal hover:bg-base-200 focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100 data-active:bg-base-200 [[data-input=pointer]_&]:focus-visible:border-transparent [[data-input=pointer]_&]:focus-visible:shadow-none [[data-input=pointer]_&]:focus-visible:outline-none [[data-input=pointer]_&]:focus-visible:ring-0 [[data-input=pointer]_&]:focus-visible:ring-offset-0"
                key={type}
                value={type}
              >
                <TaskTypeBadge showTask type={type} withLabel />
                {entry && (
                  <>
                    <span
                      aria-hidden="true"
                      className={
                        entry.scope === ownScope
                          ? "size-1.5 rounded-full bg-base-content/60"
                          : "size-1.5 rounded-full border border-base-content/60"
                      }
                    />
                    <span className="sr-only">
                      {entry.scope === ownScope
                        ? "has a template"
                        : "uses the workspace template"}
                    </span>
                  </>
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </div>

      {TASK_TYPES.map((type) => {
        const own = templates.find(
          (t) => t.type === type && t.scope === ownScope
        );
        const inherited = scope.projectId
          ? templates.find((t) => t.type === type && t.scope === "workspace")
          : undefined;
        const copy = copying.includes(type);
        return (
          <TabsContent className="pt-6" key={type} unmount={false} value={type}>
            {visited.includes(type) &&
              (!own && inherited && !copy ? (
                <InheritedTemplate
                  fieldNames={fieldNames}
                  onCreate={() => {
                    setCopying((prev) => [...prev, type]);
                    bump(type);
                  }}
                  template={inherited}
                  type={type}
                />
              ) : (
                <CardTemplateEditor
                  customFields={customFields}
                  key={`${type}-${epochs[type] ?? 0}`}
                  onSaved={(saved) => handleSaved(type, saved)}
                  scope={scope}
                  seed={copy ? inherited : null}
                  template={own ?? null}
                  type={type}
                />
              ))}
          </TabsContent>
        );
      })}
    </Tabs>
  );
}

function InheritedTemplate({
  type,
  template,
  fieldNames,
  onCreate,
}: {
  type: TaskType;
  template: CardTemplateView;
  fieldNames: Map<string, string>;
  onCreate: () => void;
}) {
  const required = requiredSummary(template, fieldNames);
  return (
    <div className="space-y-4 rounded-xl border border-base-300 bg-elevated p-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Badge
          className="h-6 rounded-md border border-base-300 px-2"
          variant="outline"
        >
          Workspace template
        </Badge>
        <span className="min-w-0 break-words font-medium text-sm">
          {template.name}
        </span>
      </div>
      <p className="max-w-prose text-base-content/60 text-sm">
        New {TASK_TYPE_LABELS[type].toLowerCase()} cards in this project start
        from the workspace template. Create a project template to change that
        for this project only.
      </p>
      <p className="text-sm">
        <span className="text-base-content/60">Required: </span>
        {required ?? "Nothing"}
        <span className="text-base-content/60">
          {" "}
          {template.enforce ? "(enforced)" : "(not enforced)"}
        </span>
      </p>
      <Button onClick={onCreate} size="sm" type="button" variant="outline">
        Create project template
      </Button>
    </div>
  );
}
