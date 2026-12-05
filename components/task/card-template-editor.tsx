"use client";

import { TrashIcon, WarningIcon } from "@phosphor-icons/react";
import * as React from "react";
import { toast } from "sonner";
import {
  deleteCardTemplateAction,
  saveCardTemplateAction,
} from "@/app/actions/card-template";
import { TaskDescriptionEditor } from "@/components/task/task-description-editor";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  editorSnapshot,
  REQUIRED_FIELD_LABELS,
  splitRequiredFields,
  templateBodyJson,
  usableSections,
} from "@/lib/card-template-ui";
import type { CardTemplateView } from "@/lib/card-templates";
import {
  CUSTOM_FIELD_KEY_PREFIX,
  headingTexts,
  MAX_REQUIRED_SECTIONS,
  REQUIRED_FIELD_KEYS,
  TEMPLATE_NAME_MAX,
} from "@/lib/card-templates";
import { headingKey } from "@/lib/description-sections";
import { tiptapHasContent } from "@/lib/notes";
import type { TaskType } from "@/lib/task-types";
import { TASK_TYPE_LABELS } from "@/lib/task-types";

export type TemplateScope = { workspaceId: string; projectId: string | null };
export type TemplateField = { id: string; name: string };

// What a new project template starts from when it copies the workspace's.
export type TemplateSeed = Pick<
  CardTemplateView,
  "name" | "body" | "requiredSections" | "requiredFields" | "enforce"
>;

// Shown at the top of every editor.
export const TEMPLATE_HELP =
  "New cards of this type start with this text when their description is empty. With Enforce on, a card can't be created until every required section has its own text and every required field is set. Enforce also applies to subtasks.";

// Matches the Label primitive, for a group's title (a legend can't be a label).
const LEGEND_CLASS = "mb-2 font-semibold text-xs uppercase tracking-wide";

const NAME_ERROR = "Template names are 1 to 80 characters.";
const NETWORK_ERROR =
  "Couldn't reach the server. Check your connection and try again.";

function parseBody(json: string): unknown {
  if (!json) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(json);
    return tiptapHasContent(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Edits the card template of one type in one scope: a name, the starting text,
 * which headings and fields a card must fill in, and whether that is enforced.
 * `template` is the saved one, or null; `seed` fills a new one from another
 * (the workspace's template, for a project override). `onSaved` gets the saved
 * template, or null after a delete.
 */
export function CardTemplateEditor({
  autoFocusName = false,
  scope,
  template,
  seed,
  type,
  customFields,
  onSaved,
}: {
  /** Move focus to the Name field when the editor appears. */
  autoFocusName?: boolean;
  scope: TemplateScope;
  template: CardTemplateView | null;
  seed?: TemplateSeed | null;
  type: TaskType;
  customFields: TemplateField[];
  onSaved: (template: CardTemplateView | null) => void;
}) {
  const start = template ?? seed ?? null;
  const [name, setName] = React.useState(
    start?.name ?? `${TASK_TYPE_LABELS[type]} template`
  );
  const [bodyJson, setBodyJson] = React.useState(() =>
    templateBodyJson(start ?? undefined)
  );
  const [sections, setSections] = React.useState<string[]>(
    start?.requiredSections ?? []
  );
  const [fields, setFields] = React.useState<string[]>(
    start?.requiredFields ?? []
  );
  const [enforce, setEnforce] = React.useState(start?.enforce ?? false);
  const [nameError, setNameError] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  const nameId = React.useId();
  const nameErrorId = React.useId();
  const enforceId = React.useId();
  const sectionCountId = React.useId();
  const nameRef = React.useRef<HTMLInputElement>(null);

  // A new template is made on a button press, so the person lands on its first
  // field instead of on the page.
  React.useEffect(() => {
    if (autoFocusName) {
      nameRef.current?.focus();
    }
  }, [autoFocusName]);

  const body = React.useMemo(() => parseBody(bodyJson), [bodyJson]);
  const headings = React.useMemo(() => headingTexts(body), [body]);
  const pickedKeys = new Set(sections.map(headingKey));
  const split = splitRequiredFields(fields, customFields);

  // What a save would send: only headings still in the text, and no custom
  // field that stopped applying.
  const sendSections = usableSections(body, sections);
  // The service takes at most this many; a 21st pick would fail the save.
  const sectionsFull = sendSections.length >= MAX_REQUIRED_SECTIONS;
  const sendFields = [
    ...split.builtIn,
    ...split.custom.map((id) => `${CUSTOM_FIELD_KEY_PREFIX}${id}`),
  ];
  const current = editorSnapshot({
    name,
    body,
    sections: sendSections,
    fields: sendFields,
    enforce,
  });
  const [baseline, setBaseline] = React.useState(() =>
    template
      ? editorSnapshot({
          name: template.name,
          body: template.body,
          sections: usableSections(template.body, template.requiredSections),
          fields: template.requiredFields,
          enforce: template.enforce,
        })
      : ""
  );
  // A template with no text and no required field would do nothing.
  const hasContent = body !== null || sendFields.length > 0;
  const dirty = current !== baseline;

  function toggleSection(heading: string, on: boolean) {
    const key = headingKey(heading);
    setSections((prev) => [
      ...prev.filter((s) => headingKey(s) !== key),
      ...(on ? [heading] : []),
    ]);
  }

  function toggleField(key: string, on: boolean) {
    setFields((prev) => [
      ...prev.filter((k) => k !== key),
      ...(on ? [key] : []),
    ]);
  }

  async function handleSave() {
    const trimmed = name.trim();
    if (trimmed.length < 1 || trimmed.length > TEMPLATE_NAME_MAX) {
      setNameError(true);
      nameRef.current?.focus();
      return;
    }
    setSaving(true);
    try {
      const result = await saveCardTemplateAction({
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        type,
        name: trimmed,
        body,
        requiredSections: sendSections,
        requiredFields: sendFields,
        enforce,
      });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success("Template saved.");
      // Take back what the server kept (a field that stopped applying is gone).
      setSections(result.template.requiredSections);
      setFields(result.template.requiredFields);
      setBaseline(current);
      onSaved(result.template);
    } catch {
      toast.error(NETWORK_ERROR);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!template) {
      return;
    }
    setDeleting(true);
    try {
      const result = await deleteCardTemplateAction(template.id);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      toast.success("Template deleted.");
      setDeleteOpen(false);
      onSaved(null);
    } catch {
      toast.error(NETWORK_ERROR);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <p className="max-w-prose text-base-content/60 text-sm">
        {TEMPLATE_HELP}
      </p>

      <div className="space-y-2">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          aria-describedby={nameError ? nameErrorId : undefined}
          aria-invalid={nameError ? true : undefined}
          autoComplete="off"
          id={nameId}
          maxLength={TEMPLATE_NAME_MAX}
          onChange={(event) => {
            setName(event.target.value);
            setNameError(false);
          }}
          ref={nameRef}
          value={name}
        />
        {nameError && (
          <p className="text-error text-xs" id={nameErrorId} role="alert">
            {NAME_ERROR}
          </p>
        )}
      </div>

      <fieldset className="min-w-0">
        <legend className={LEGEND_CLASS}>Template</legend>
        <TaskDescriptionEditor
          ariaLabel="Template"
          onChange={setBodyJson}
          placeholder="Add the headings and prompts a new card should start with. Type '/' for commands"
          value={bodyJson}
        />
      </fieldset>

      <fieldset className="min-w-0">
        <legend className={LEGEND_CLASS}>Required sections</legend>
        <div className="rounded-xl border border-base-300 px-4 py-2">
          {headings.length > 0 ? (
            <>
              <ul>
                {headings.map((heading, index) => {
                  const id = `${nameId}-section-${index}`;
                  const checked = pickedKeys.has(headingKey(heading));
                  return (
                    <li
                      className="flex min-h-9 items-center gap-3"
                      key={heading}
                    >
                      <Checkbox
                        aria-describedby={
                          !checked && sectionsFull ? sectionCountId : undefined
                        }
                        checked={checked}
                        disabled={!checked && sectionsFull}
                        id={id}
                        onCheckedChange={(on) =>
                          toggleSection(heading, on === true)
                        }
                      />
                      <Label
                        className="min-w-0 flex-1 cursor-pointer break-words py-2"
                        htmlFor={id}
                      >
                        {heading}
                      </Label>
                    </li>
                  );
                })}
              </ul>
              <p
                className="border-base-300 border-t py-2 text-base-content/60 text-xs"
                id={sectionCountId}
              >
                {sendSections.length} of {MAX_REQUIRED_SECTIONS} selected.
                {sectionsFull && " Clear one to choose another heading."}
              </p>
            </>
          ) : (
            <p className="py-2 text-base-content/60 text-sm">
              Add a heading to the template to require a section. A card then
              needs its own text under that heading.
            </p>
          )}
        </div>
      </fieldset>

      <fieldset className="min-w-0">
        <legend className={LEGEND_CLASS}>Required fields</legend>
        <div className="rounded-xl border border-base-300 px-4 py-2">
          <ul>
            {REQUIRED_FIELD_KEYS.map((key) => {
              const id = `${nameId}-field-${key}`;
              return (
                <li className="flex min-h-9 items-center gap-3" key={key}>
                  <Checkbox
                    checked={split.builtIn.includes(key)}
                    id={id}
                    onCheckedChange={(on) => toggleField(key, on === true)}
                  />
                  <Label
                    className="min-w-0 flex-1 cursor-pointer py-2"
                    htmlFor={id}
                  >
                    {REQUIRED_FIELD_LABELS[key]}
                  </Label>
                </li>
              );
            })}
            {customFields.map((field) => {
              const key = `${CUSTOM_FIELD_KEY_PREFIX}${field.id}`;
              const id = `${nameId}-field-${field.id}`;
              return (
                <li className="flex min-h-9 items-center gap-3" key={key}>
                  <Checkbox
                    checked={split.custom.includes(field.id)}
                    id={id}
                    onCheckedChange={(on) => toggleField(key, on === true)}
                  />
                  <Label
                    className="min-w-0 flex-1 cursor-pointer break-words py-2"
                    htmlFor={id}
                  >
                    {field.name}
                  </Label>
                </li>
              );
            })}
            {split.stale.map((id) => (
              <li
                className="flex min-h-9 items-start gap-3 py-2 text-sm"
                key={id}
              >
                <WarningIcon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-warning"
                  weight="fill"
                />
                <span className="min-w-0 break-words">
                  <s className="text-base-content/60">
                    A custom field that no longer applies
                  </s>
                  <span className="block text-base-content/60 text-xs">
                    Cards ignore it. It is removed when you save.
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </fieldset>

      <div className="flex min-h-9 items-center gap-3">
        <Switch checked={enforce} id={enforceId} onCheckedChange={setEnforce} />
        <Label className="cursor-pointer py-2" htmlFor={enforceId}>
          Enforce
        </Label>
      </div>

      {/* Save comes first in the DOM, so the tab order is the visual order
          below sm (Save above Delete); from sm up the row is reversed to put
          Delete on the left. */}
      <div className="flex flex-col gap-3 border-base-300 border-t pt-4 sm:flex-row-reverse sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 sm:justify-end">
          {dirty && !saving && (
            <span className="text-base-content/60 text-xs">
              Unsaved changes
            </span>
          )}
          <Button
            className="flex-1 sm:flex-none"
            disabled={saving || !dirty || !hasContent}
            onClick={handleSave}
            size="sm"
            type="button"
          >
            {saving && <Spinner className="size-4" />}
            Save template
          </Button>
        </div>
        {template ? (
          <Button
            className="text-error"
            onClick={() => setDeleteOpen(true)}
            size="sm"
            type="button"
            variant="ghost"
          >
            <TrashIcon className="size-4" />
            Delete template
          </Button>
        ) : (
          <span />
        )}
      </div>

      <Dialog
        onOpenChange={(next) => {
          if (!(next || deleting)) {
            setDeleteOpen(false);
          }
        }}
        open={deleteOpen}
      >
        <DialogContent
          className="rounded-xl text-center sm:max-w-sm"
          showCloseButton={false}
        >
          <div className="flex justify-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-error/10">
              <TrashIcon className="size-6 text-error" weight="fill" />
            </div>
          </div>
          <div className="space-y-1.5">
            <DialogTitle className="text-center font-bold text-base">
              Delete this template?
            </DialogTitle>
            <DialogDescription className="text-center">
              {scope.projectId
                ? "New cards of this type will start empty, or from the workspace template if there is one."
                : "New cards of this type will start empty."}
            </DialogDescription>
          </div>
          <div className="mt-1 flex gap-3">
            <Button
              className="flex-1"
              disabled={deleting}
              onClick={() => setDeleteOpen(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              className="flex-1 bg-error text-error-content hover:bg-error/90"
              disabled={deleting}
              onClick={handleDelete}
              type="button"
            >
              {deleting && <Spinner className="size-4" />}
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
