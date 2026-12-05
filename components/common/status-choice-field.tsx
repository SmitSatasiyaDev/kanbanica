"use client";

import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  normalizeStatusChoice,
  templateChoiceValue,
} from "@/lib/status-choice";
import { templateShortLabel } from "@/lib/status-settings-ui";
import type { StatusTemplateId } from "@/lib/status-templates";
import { STATUS_TEMPLATE_IDS, STATUS_TEMPLATES } from "@/lib/status-templates";

export interface CopyStatusSource {
  firstListName: string;
  id: string;
  logoEmoji: string | null;
  name: string;
}

interface StatusChoiceFieldProps {
  /** Projects whose first list's statuses can be copied. */
  copySources: CopyStatusSource[];
  id: string;
  onValueChange: (value: string) => void;
  /** `template:<id>` or a project id; see `lib/status-choice.ts`. */
  value: string;
}

// Let the label span inside a SelectItem shrink so its text can truncate.
const ITEM_CLASS = "[&>span:last-child]:min-w-0";

function sourceName(source: CopyStatusSource) {
  return `${source.logoEmoji ? `${source.logoEmoji} ` : ""}${source.name}`;
}

function TemplatePreview({
  hintId,
  template,
}: {
  hintId: string;
  template: StatusTemplateId;
}) {
  return (
    <ul
      className="flex flex-wrap gap-x-3.5 gap-y-1 text-base-content/60 text-xs"
      id={hintId}
    >
      {STATUS_TEMPLATES[template].seeds.map((seed) => (
        <li className="flex min-w-0 items-center gap-1.5" key={seed.name}>
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: seed.color }}
          />
          <span className="break-words">{seed.name}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The "Statuses" field of the create project and create list dialogs: a
 * template, or another project to copy the statuses of.
 */
export function StatusChoiceField({
  copySources,
  id,
  onValueChange,
  value,
}: StatusChoiceFieldProps) {
  const hintId = `${id}-hint`;
  const labelId = `${id}-label`;
  const current = normalizeStatusChoice(
    value,
    copySources.map((s) => s.id)
  );
  const copySource = copySources.find((s) => s.id === current);
  const template = STATUS_TEMPLATE_IDS.find(
    (t) => templateChoiceValue(t) === current
  );
  const triggerTitle = copySource
    ? `Copy from ${sourceName(copySource)}`
    : template
      ? STATUS_TEMPLATES[template].label
      : undefined;

  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id} id={labelId}>
        Statuses
      </Label>
      <Select onValueChange={onValueChange} value={current}>
        <SelectTrigger
          aria-describedby={hintId}
          aria-labelledby={labelId}
          className="w-full min-w-0"
          id={id}
          title={triggerTitle}
        >
          <SelectValue className="min-w-0" />
        </SelectTrigger>
        <SelectContent className="p-1.5">
          {STATUS_TEMPLATE_IDS.map((t) => (
            <SelectItem
              className={ITEM_CLASS}
              key={t}
              title={STATUS_TEMPLATES[t].label}
              value={templateChoiceValue(t)}
            >
              {/* A short label: the chips under the select list the names. */}
              <span
                className="min-w-0 truncate"
                title={STATUS_TEMPLATES[t].label}
              >
                {templateShortLabel(t)}
              </span>
            </SelectItem>
          ))}
          {copySources.length > 0 && <SelectSeparator />}
          {copySources.map((source) => {
            const label = `Copy from ${sourceName(source)}`;
            return (
              <SelectItem
                className={ITEM_CLASS}
                key={source.id}
                title={label}
                value={source.id}
              >
                <span className="min-w-0 truncate" title={label}>
                  {label}
                </span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
      {copySource ? (
        <p className="break-words text-base-content/60 text-xs" id={hintId}>
          {`Copies the statuses and roles of "${copySource.firstListName}" in ${copySource.name}.`}
        </p>
      ) : template ? (
        <TemplatePreview hintId={hintId} template={template} />
      ) : null}
    </div>
  );
}
