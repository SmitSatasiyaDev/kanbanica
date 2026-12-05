"use client";

import {
  CalendarBlankIcon,
  CheckIcon,
  DotsThreeIcon,
  FlagIcon,
  GearIcon,
  PlusIcon,
  TagIcon,
  UserIcon,
  XIcon,
} from "@phosphor-icons/react";
import { format } from "date-fns";
import * as React from "react";
import { toast } from "sonner";
import { listCardTemplatesAction } from "@/app/actions/card-template";
import {
  type CustomFieldRow,
  getCustomFieldDefinitions,
} from "@/app/actions/custom-field";
import {
  createSubtask,
  createTask,
  getWorkspaceMembers,
  updateTask,
} from "@/app/actions/task";
import { createTag, getWorkspaceTags } from "@/app/actions/task-tag";
import { useToday } from "@/components/common/timezone-provider";
import { UserAvatar } from "@/components/common/user-avatar";
import { ManageStatusesDialog } from "@/components/list/manage-statuses-dialog";
import { CustomFieldEditor } from "@/components/task/custom-field-editors";
import { EpicPicker } from "@/components/task/epic-picker";
import { MemberSearchInput } from "@/components/task/member-search-input";
import { TaskDescriptionEditor } from "@/components/task/task-description-editor";
import { TaskTypeSelect } from "@/components/task/task-type-select";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useNoteImageUpload } from "@/hooks/use-note-image-upload";
import {
  descriptionForType,
  isTemplateRefusal,
  requiredName,
  requiredSummary,
  templateForType,
  withoutUploads,
} from "@/lib/card-template-ui";
import {
  type CardTemplateView,
  CUSTOM_FIELD_KEY_PREFIX,
} from "@/lib/card-templates";
import { dateStrToLocalDate, dateToDay } from "@/lib/due-date";
import type { EpicRef } from "@/lib/epics";
import { filterMembersByQuery } from "@/lib/member-search";
import { tiptapHasContent } from "@/lib/notes";
import type { StatusRole } from "@/lib/status-templates";
import { landingStatusOf } from "@/lib/status-ui-picks";
import type { TaskType } from "@/lib/task-types";
import { cn } from "@/lib/utils";

type Priority = "NONE" | "LOW" | "MEDIUM" | "HIGH" | "URGENT";

interface Status {
  color: string;
  id: string;
  listId?: string | null;
  name: string;
  orderIndex?: number;
  role?: StatusRole | null;
  type: "OPEN" | "ACTIVE" | "CLOSED";
}

interface CreateTaskModalProps {
  canManage?: boolean;
  /** Preselect a due date when opening (e.g. the day clicked in Calendar view). */
  defaultDueDate?: Date | null;
  defaultStatusId?: string;
  /** Typed ahead of opening, e.g. the title of a quick subtask the template refused. */
  initialTitle?: string;
  listId: string;
  onCreated?: (taskId: string) => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  spaceId: string;
  statuses: Status[];
  /**
   * Subtask mode: the card is created under this task, in the task's own list
   * (the list is fixed; `listId` and `statuses` must be that list's). The
   * template's Required block applies as for any other create.
   */
  subtaskOf?: { id: string; title: string };
  workspaceId: string;
}

const PRIORITY_OPTIONS: {
  value: Priority;
  label: string;
  color: string;
  icon: string;
}[] = [
  {
    value: "NONE",
    label: "No Priority",
    color: "text-base-content/60",
    icon: "😴",
  },
  { value: "LOW", label: "Low", color: "text-blue-500", icon: "🦥" },
  { value: "MEDIUM", label: "Medium", color: "text-yellow-500", icon: "🚶" },
  { value: "HIGH", label: "High", color: "text-orange-500", icon: "🏃" },
  { value: "URGENT", label: "Urgent", color: "text-red-500", icon: "🚨" },
];

export function CreateTaskModal({
  open,
  onOpenChange,
  workspaceId,
  spaceId,
  listId,
  statuses: initialStatuses,
  defaultStatusId,
  defaultDueDate,
  initialTitle,
  onCreated,
  canManage,
  subtaskOf,
}: CreateTaskModalProps) {
  const idBase = React.useId();
  const noun = subtaskOf ? "subtask" : "task";
  const [localStatuses, setLocalStatuses] = React.useState(initialStatuses);
  const [manageStatusesOpen, setManageStatusesOpen] = React.useState(false);
  const today = useToday();
  const [title, setTitle] = React.useState("");
  const [descriptionJson, setDescriptionJson] = React.useState("");
  const descImages = useNoteImageUpload({
    deferred: true,
    acceptAllFiles: true,
  });
  // A new task lands where the list says new work starts (the Todo role),
  // not on whichever status happens to come first.
  const [statusId, setStatusId] = React.useState(
    defaultStatusId ?? landingStatusOf(initialStatuses, listId)?.id ?? ""
  );

  React.useEffect(() => {
    setLocalStatuses(initialStatuses);
  }, [initialStatuses]);
  const [priority, setPriority] = React.useState<Priority>("NONE");
  const [taskType, setTaskType] = React.useState<TaskType>("task");
  const [dueDate, setDueDate] = React.useState<Date | null>(null);
  const [assigneeIds, setAssigneeIds] = React.useState<string[]>([]);
  const [tagIds, setTagIds] = React.useState<string[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [statusPopoverOpen, setStatusPopoverOpen] = React.useState(false);
  const [assigneePopoverOpen, setAssigneePopoverOpen] = React.useState(false);
  const [dueDatePopoverOpen, setDueDatePopoverOpen] = React.useState(false);
  const [priorityPopoverOpen, setPriorityPopoverOpen] = React.useState(false);
  const [tagPopoverOpen, setTagPopoverOpen] = React.useState(false);

  const [members, setMembers] = React.useState<
    { userId: string; name: string; image: string | null }[]
  >([]);
  const [allTags, setAllTags] = React.useState<
    { id: string; name: string; color: string }[]
  >([]);
  const [tagSearch, setTagSearch] = React.useState("");
  const [memberSearch, setMemberSearch] = React.useState("");

  // Card templates: the effective template of each type for this project, the
  // definitions of the custom fields an enforced template requires, and what
  // the person typed into those. `descriptionRef` and `prefillRef` let an
  // async load read the latest text: the description stays the person's own as
  // soon as it differs from the text a template put there.
  const [templates, setTemplates] = React.useState<CardTemplateView[]>([]);
  const [fieldDefs, setFieldDefs] = React.useState<CustomFieldRow[]>([]);
  const [fieldValues, setFieldValues] = React.useState<Record<string, unknown>>(
    {}
  );
  const [epic, setEpic] = React.useState<EpicRef | null>(null);
  const [editorNonce, setEditorNonce] = React.useState(0);
  const descriptionRef = React.useRef(descriptionJson);
  descriptionRef.current = descriptionJson;
  const prefillRef = React.useRef<string | null>(null);
  const taskTypeRef = React.useRef<TaskType>(taskType);
  taskTypeRef.current = taskType;

  function applyTemplateFor(type: TaskType, list: CardTemplateView[]) {
    const next = descriptionForType({
      current: descriptionRef.current,
      lastPrefill: prefillRef.current,
      next: templateForType(list, type),
    });
    prefillRef.current = next.prefill;
    if (next.changed) {
      descriptionRef.current = next.json;
      setDescriptionJson(next.json);
      // The editor takes its text when it mounts, and cannot be emptied from
      // outside, so a new key gives it the new text.
      setEditorNonce((n) => n + 1);
    }
  }

  function handleTypeChange(next: TaskType) {
    setTaskType(next);
    if (next === "epic") {
      setEpic(null);
    }
    applyTemplateFor(next, templates);
  }

  React.useEffect(() => {
    let active = true;
    if (open) {
      setStatusId(
        defaultStatusId ?? landingStatusOf(localStatuses, listId)?.id ?? ""
      );
      setTitle(initialTitle ?? "");
      setDescriptionJson("");
      descriptionRef.current = "";
      prefillRef.current = null;
      descImages.reset();
      setPriority("NONE");
      setTaskType("task");
      setDueDate(defaultDueDate ?? null);
      setAssigneeIds([]);
      setTagIds([]);
      setTemplates([]);
      setFieldDefs([]);
      setFieldValues({});
      setEpic(null);
      setError("");

      listCardTemplatesAction({ projectId: spaceId })
        .then(async (res) => {
          if (!(active && "ok" in res)) {
            return;
          }
          setTemplates(res.templates);
          applyTemplateFor(taskTypeRef.current, res.templates);
          // Custom fields are named and edited only when a template enforces
          // one, so the extra request is made only then.
          const needsFields = res.templates.some(
            (t) =>
              t.enforce &&
              t.requiredFields.some((key) =>
                key.startsWith(CUSTOM_FIELD_KEY_PREFIX)
              )
          );
          if (needsFields) {
            const defs = await getCustomFieldDefinitions(
              workspaceId,
              spaceId,
              null
            );
            if (active && "fields" in defs) {
              setFieldDefs(defs.fields);
            }
          }
        })
        // A template that cannot load leaves the modal as it was: the server
        // still enforces the template when the card is created.
        .catch(() => undefined);

      Promise.all([
        getWorkspaceMembers(workspaceId),
        getWorkspaceTags(workspaceId),
      ]).then(([mem, tags]) => {
        if (mem && !("error" in mem)) {
          setMembers(
            mem.members
              .filter(
                (m): m is typeof m & { userId: string } => m.userId !== null
              )
              .map((m) => ({ userId: m.userId!, name: m.name, image: m.image }))
          );
        }
        if (tags && !("error" in tags)) {
          setAllTags(tags.tags);
        }
      });
    }
    return () => {
      active = false;
    };
  }, [
    open,
    defaultStatusId,
    defaultDueDate,
    initialTitle,
    workspaceId,
    spaceId,
    localStatuses[0]?.id,
    descImages.reset,
  ]);

  // Statuses may load asynchronously after the modal opens. Once they're
  // available, make sure a valid status is selected so the task is never
  // created without one (otherwise it lands in "No Status").
  React.useEffect(() => {
    if (!open || localStatuses.length === 0) {
      return;
    }
    setStatusId((prev) =>
      prev && localStatuses.some((s) => s.id === prev)
        ? prev
        : (defaultStatusId ??
          landingStatusOf(localStatuses, listId)?.id ??
          localStatuses[0].id)
    );
  }, [open, localStatuses, defaultStatusId, listId]);

  // The template of the chosen type counts only when it is enforced: the
  // person is told what it requires and fills in the custom fields it names.
  // The server decides whether the card passes.
  const enforcedTemplate = (() => {
    const template = templateForType(templates, taskType);
    return template?.enforce ? template : undefined;
  })();
  const fieldNames = new Map(fieldDefs.map((f) => [f.id, f.name]));
  const requiredText = enforcedTemplate
    ? requiredSummary(enforcedTemplate, fieldNames)
    : null;
  const requiredSectionCount = enforcedTemplate?.requiredSections.length ?? 0;
  const requiredFieldDefs = enforcedTemplate
    ? enforcedTemplate.requiredFields
        .filter((key) => key.startsWith(CUSTOM_FIELD_KEY_PREFIX))
        .map((key) =>
          fieldDefs.find(
            (f) => f.id === key.slice(CUSTOM_FIELD_KEY_PREFIX.length)
          )
        )
        .filter((f): f is CustomFieldRow => f !== undefined)
    : [];
  // The built-in controls the enforced template requires, named as such.
  const requiredKeys = new Set(enforcedTemplate?.requiredFields ?? []);

  // A refusal from the server (a template's missing parts, say) is about the
  // card as it was sent, so it goes away as soon as the card changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these values are the trigger, not read inside
  React.useEffect(() => {
    setError("");
  }, [
    descriptionJson,
    priority,
    taskType,
    dueDate,
    assigneeIds,
    tagIds,
    fieldValues,
  ]);

  // The refusal sits under the title and the body scrolls, so bring it into
  // view when it appears: the Create button is in the footer, far from it.
  const errorRef = React.useRef<HTMLParagraphElement>(null);
  React.useEffect(() => {
    if (error) {
      errorRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [error]);

  async function handleSubmit() {
    if (!title.trim()) {
      setError(
        subtaskOf ? "Subtask name is required" : "Task name is required"
      );
      return;
    }
    setLoading(true);
    setError("");

    let doc: unknown;
    if (descriptionJson) {
      try {
        const parsed = JSON.parse(descriptionJson);
        if (tiptapHasContent(parsed)) {
          doc = parsed;
        }
      } catch {
        doc = undefined;
      }
    }
    const hasImages = descImages.hasPending();

    // When there are pending images we DON'T save the description yet — the task
    // row must never hold keyless placeholder image nodes. We upload the images
    // against the new taskId, then persist the finalized description exactly once.
    // An enforced template reads the text when the card is created, so it gets
    // the text without the image placeholders (the images follow, as above).
    const sendDescription = hasImages
      ? enforcedTemplate && doc
        ? withoutUploads(doc)
        : undefined
      : doc;
    const customFields = requiredFieldDefs
      .filter(
        (f) => fieldValues[f.id] !== undefined && fieldValues[f.id] !== null
      )
      .map((f) => ({ field: f.id, value: fieldValues[f.id] }));
    // Set once the card exists, so a failure after that is told apart from one
    // before it (retrying the second would make a duplicate).
    let createdTaskId: string | null = null;
    try {
      // A subtask goes through the subtask action: the parent decides the list
      // and the project, so the template that applies is the same one.
      const res = subtaskOf
        ? await createSubtask(
            workspaceId,
            spaceId,
            subtaskOf.id,
            title.trim(),
            {
              statusId: statusId || undefined,
              type: taskType,
              description: sendDescription,
              priority,
              dueDateEnd: dueDate ? dateToDay(dueDate) : undefined,
              assigneeIds,
              tagIds,
              ...(customFields.length > 0 ? { customFields } : {}),
            }
          )
        : await createTask(workspaceId, spaceId, listId, {
            title: title.trim(),
            statusId,
            priority,
            type: taskType,
            description: sendDescription,
            dueDateEnd: dueDate ? dateToDay(dueDate) : null,
            assigneeIds,
            tagIds,
            ...(epic ? { epicId: epic.id } : {}),
            ...(customFields.length > 0 ? { customFields } : {}),
          });
      if ("error" in res) {
        // A template refusal lists what is missing, and the line under the
        // title (which stays) already says it, so it gets no toast. Any other
        // refusal (the task limit, say) shows in both places.
        if (!isTemplateRefusal(res.error)) {
          toast.error(res.error);
        }
        setError(res.error);
        return;
      }
      createdTaskId = res.taskId;

      if (hasImages) {
        const {
          total,
          uploaded,
          failed,
          doc: finalDoc,
        } = await descImages.flushPending(res.taskId);
        // Deep-clone to strip ProseMirror null-prototype attrs (React Flight drops them).
        const finalDescription = finalDoc
          ? (JSON.parse(JSON.stringify(finalDoc)) as unknown)
          : undefined;
        if (finalDescription && tiptapHasContent(finalDescription)) {
          await updateTask(workspaceId, spaceId, listId, res.taskId, {
            description: finalDescription,
          });
        }
        if (failed > 0) {
          toast.error(
            `${uploaded} of ${total} images uploaded. You can retry from the task description.`
          );
        }
      }

      await onCreated?.(res.taskId);
      onOpenChange(false);
    } catch {
      if (createdTaskId) {
        toast.error(
          `The ${noun} was created, but finishing it failed. Open it from the list to check.`
        );
        onOpenChange(false);
      } else {
        toast.error(`Couldn't create the ${noun}. Try again.`);
      }
    } finally {
      setLoading(false);
    }
  }

  const currentStatus = localStatuses.find((s) => s.id === statusId);
  const currentPriority = PRIORITY_OPTIONS.find((p) => p.value === priority)!;
  const selectedMembers = members.filter((m) => assigneeIds.includes(m.userId));
  const selectedTags = allTags.filter((t) => tagIds.includes(t.id));
  // What each of the four built-in chips shows, so its accessible name can
  // start with the same text (and say "required" when the template needs it).
  const assigneeText =
    selectedMembers.length === 0
      ? "Assignee"
      : selectedMembers.length === 1
        ? selectedMembers[0].name.split(" ")[0]
        : `${selectedMembers.length} assignees`;
  const dueDateText = dueDate ? format(dueDate, "MMM d") : "Due date";
  const priorityText = priority === "NONE" ? "Priority" : currentPriority.label;
  const tagsText =
    selectedTags.length > 0
      ? selectedTags.map((t) => t.name).join(", ")
      : "Tags";
  const chipName = (text: string, key: string) =>
    requiredKeys.has(key) ? requiredName(text, true) : undefined;
  const filteredTags = allTags.filter((t) =>
    t.name.toLowerCase().includes(tagSearch.toLowerCase())
  );
  const exactTagMatch = allTags.some(
    (t) => t.name.toLowerCase() === tagSearch.toLowerCase()
  );

  return (
    <>
      <Dialog
        onOpenChange={(o) => {
          if (!o && loading) {
            return;
          }
          onOpenChange(o);
        }}
        open={open}
      >
        <DialogContent
          aria-describedby={undefined}
          className="sm:max-w-2xl p-0 gap-0 overflow-hidden max-h-[85vh] flex flex-col"
          // Don't let Esc / outside-click abandon the modal while the task is
          // being created and its images uploaded.
          onEscapeKeyDown={(e) => {
            if (loading) {
              e.preventDefault();
            }
          }}
          onInteractOutside={(e) => {
            if (loading) {
              e.preventDefault();
            }
          }}
          onPointerDownOutside={(e) => {
            if (loading) {
              e.preventDefault();
            }
          }}
          showCloseButton={false}
        >
          <DialogHeader className="sr-only">
            <DialogTitle>
              {subtaskOf ? "Create subtask" : "Create Task"}
            </DialogTitle>
          </DialogHeader>

          {/* Top bar: tab + close button */}
          <div className="flex items-center border-b px-5 shrink-0">
            <button
              className="border-b-2 border-primary py-3 px-1 text-sm font-medium text-base-content"
              type="button"
            >
              {subtaskOf ? "Subtask" : "Task"}
            </button>
            <div className="flex-1" />
            <button
              aria-label="Close"
              className="flex size-7 items-center justify-center rounded-md text-base-content/60 hover:bg-base-200 hover:text-base-content transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={loading}
              onClick={() => onOpenChange(false)}
              type="button"
            >
              <XIcon className="size-4" />
            </button>
          </div>

          {/* Body — scrolls so the footer (Create button) stays visible even
            with a long description or images. */}
          <div className="px-6 py-4 space-y-3 flex-1 overflow-y-auto min-h-0">
            {/* The parent. The list is the parent's own and has no control. */}
            {subtaskOf && (
              <p className="flex min-w-0 items-baseline gap-1.5 text-xs text-base-content/60">
                <span className="shrink-0">Subtask of</span>
                <span className="line-clamp-2 min-w-0 break-words font-medium text-base-content">
                  {subtaskOf.title}
                </span>
              </p>
            )}

            {/* Title */}
            <input
              aria-label={subtaskOf ? "Subtask name" : "Task name"}
              autoFocus
              className="w-full text-xl font-semibold bg-transparent outline-none placeholder:text-base-content/40"
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={subtaskOf ? "Subtask name" : "Task Name"}
              value={title}
            />

            {/* What an enforced template requires, right under the title where
                it is read before the description is written, and the custom
                fields it names. The built-in fields are the controls below. */}
            {requiredText && (
              <p className="text-base-content/60 text-xs">
                Required: {requiredText}.
                {requiredSectionCount > 0 &&
                  " Add your own text under each required section; a screenshot alone does not count."}
              </p>
            )}
            {requiredFieldDefs.length > 0 && (
              <div className="space-y-2">
                {requiredFieldDefs.map((field) => (
                  // biome-ignore lint/a11y/useSemanticElements: a fieldset would restyle the row; the group role names it the same way
                  <div
                    aria-labelledby={`${idBase}-field-${field.id}`}
                    className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3"
                    key={field.id}
                    role="group"
                  >
                    <span
                      className="min-w-0 break-words text-base-content/60 text-xs sm:w-32 sm:shrink-0"
                      id={`${idBase}-field-${field.id}`}
                    >
                      {field.name}
                      {/* aria-required is not allowed on a group, so the
                          label itself says it. */}
                      <span className="sr-only">, required</span>
                    </span>
                    {/* 36px to tap below sm, as on the task page */}
                    <div className="min-w-0 max-sm:[&_button]:min-h-9 max-sm:[&_input]:min-h-9 sm:flex-1">
                      <CustomFieldEditor
                        disabled={loading}
                        field={field}
                        members={members.map((m) => ({
                          userId: m.userId,
                          name: m.name,
                          image: m.image,
                          email: null,
                        }))}
                        onChange={async (value) => {
                          setFieldValues((prev) => ({
                            ...prev,
                            [field.id]: value,
                          }));
                        }}
                        value={fieldValues[field.id] ?? null}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {error && (
              <p className="text-sm text-error" ref={errorRef} role="alert">
                {error}
              </p>
            )}

            {/* Description — rich text with inline image paste/drop (deferred
              upload: images upload after the task is created). Keyed on `open`
              so it remounts empty each time the modal is reopened (the modal
              stays mounted; its editor content would otherwise persist). */}
            <TaskDescriptionEditor
              imageUpload={descImages}
              key={`${open ? "open" : "closed"}-${editorNonce}`}
              onChange={setDescriptionJson}
              placeholder="Add a description… Type '/' for commands or paste an image"
              spaceId={spaceId}
              value={descriptionJson}
              workspaceId={workspaceId}
            />

            {/* Quick fields row */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {/* Status */}
              <Popover
                onOpenChange={setStatusPopoverOpen}
                open={statusPopoverOpen}
              >
                <PopoverTrigger asChild>
                  <button
                    className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold text-base-content transition-colors hover:bg-base-200"
                    style={{ borderColor: currentStatus?.color }}
                    type="button"
                  >
                    {currentStatus && (
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: currentStatus.color }}
                      />
                    )}
                    {currentStatus?.name ?? "Status"}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-52 p-0">
                  <div
                    className="max-h-60 overflow-y-auto p-1"
                    onWheel={(e) => e.stopPropagation()}
                  >
                    {(["OPEN", "ACTIVE", "CLOSED"] as const).map((type) => {
                      const group = localStatuses.filter(
                        (s) => s.type === type
                      );
                      if (group.length === 0) {
                        return null;
                      }
                      const label =
                        type === "OPEN"
                          ? "Not started"
                          : type === "ACTIVE"
                            ? "Active"
                            : "Closed";
                      return (
                        <div key={type}>
                          <div className="flex items-center px-2 pt-2 pb-0.5">
                            <span className="flex-1 text-2xs font-semibold uppercase tracking-wider text-base-content/60">
                              {label}
                            </span>
                            {canManage && (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <button
                                    className="flex size-4 items-center justify-center rounded text-base-content/60 hover:bg-base-200 hover:text-base-content transition-colors"
                                    onClick={(e) => e.stopPropagation()}
                                    type="button"
                                  >
                                    <DotsThreeIcon
                                      className="size-3.5"
                                      weight="bold"
                                    />
                                  </button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent
                                  align="start"
                                  className="w-36"
                                  side="right"
                                >
                                  <DropdownMenuItem
                                    onClick={() => {
                                      setStatusPopoverOpen(false);
                                      setManageStatusesOpen(true);
                                    }}
                                  >
                                    <GearIcon className="size-3.5" />
                                    Edit statuses
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                          </div>
                          {group.map((s) => (
                            <button
                              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-base-200"
                              key={s.id}
                              onClick={() => {
                                setStatusId(s.id);
                                setStatusPopoverOpen(false);
                              }}
                              type="button"
                            >
                              <span
                                className="size-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: s.color }}
                              />
                              <span className="flex-1 text-left">{s.name}</span>
                              {s.id === statusId && (
                                <CheckIcon className="size-3.5 text-primary" />
                              )}
                            </button>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>

              {/* Assignee */}
              <Popover
                onOpenChange={(o) => {
                  setAssigneePopoverOpen(o);
                  if (!o) {
                    setMemberSearch("");
                  }
                }}
                open={assigneePopoverOpen}
              >
                <PopoverTrigger asChild>
                  <button
                    aria-label={chipName(assigneeText, "assignee")}
                    className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs text-base-content/60 hover:bg-base-200 hover:text-base-content transition-colors"
                    type="button"
                  >
                    {selectedMembers.length > 0 ? (
                      <>
                        <div className="flex -space-x-1">
                          {selectedMembers.slice(0, 2).map((m) => (
                            <UserAvatar
                              className="border border-base-100"
                              image={m.image}
                              key={m.userId}
                              name={m.name}
                              size="xs"
                            />
                          ))}
                        </div>
                        <span>{assigneeText}</span>
                      </>
                    ) : (
                      <>
                        <UserIcon className="size-3.5" />
                        Assignee
                      </>
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-52 p-2">
                  <p className="text-xs text-base-content/60 px-1 mb-1.5">
                    Select members
                  </p>
                  <MemberSearchInput
                    onChange={setMemberSearch}
                    value={memberSearch}
                  />
                  <div className="space-y-0.5 max-h-48 overflow-y-auto">
                    {filterMembersByQuery(members, memberSearch).length ===
                      0 && (
                      <p className="px-2 py-1.5 text-xs text-base-content/60">
                        No members found
                      </p>
                    )}
                    {filterMembersByQuery(members, memberSearch).map((m) => {
                      const selected = assigneeIds.includes(m.userId);
                      return (
                        <button
                          className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-base-200"
                          key={m.userId}
                          onClick={() =>
                            setAssigneeIds((prev) =>
                              selected
                                ? prev.filter((id) => id !== m.userId)
                                : [...prev, m.userId]
                            )
                          }
                          type="button"
                        >
                          <UserAvatar
                            className="shrink-0"
                            image={m.image}
                            name={m.name}
                            size="sm"
                          />
                          <span className="flex-1 truncate text-left">
                            {m.name}
                          </span>
                          {selected && (
                            <CheckIcon className="size-3.5 text-primary shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>

              {/* Due date */}
              <Popover
                onOpenChange={setDueDatePopoverOpen}
                open={dueDatePopoverOpen}
              >
                <PopoverTrigger asChild>
                  <button
                    aria-label={chipName(dueDateText, "dueDate")}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs hover:bg-base-200 transition-colors",
                      dueDate
                        ? "text-base-content"
                        : "text-base-content/60 hover:text-base-content"
                    )}
                    type="button"
                  >
                    <CalendarBlankIcon className="size-3.5" />
                    {dueDateText}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-auto p-0">
                  <Calendar
                    // When opened from a Calendar day, allow any date (incl. past);
                    // otherwise keep the default "no past dates" restriction.
                    disabled={
                      defaultDueDate
                        ? undefined
                        : { before: dateStrToLocalDate(today) }
                    }
                    mode="single"
                    onSelect={(date) => {
                      setDueDate(date ?? null);
                      setDueDatePopoverOpen(false);
                    }}
                    selected={dueDate ?? undefined}
                  />
                </PopoverContent>
              </Popover>

              {/* Priority */}
              <Popover
                onOpenChange={setPriorityPopoverOpen}
                open={priorityPopoverOpen}
              >
                <PopoverTrigger asChild>
                  <button
                    aria-label={chipName(priorityText, "priority")}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors hover:bg-base-200",
                      currentPriority.color
                    )}
                    type="button"
                  >
                    {priority === "NONE" ? (
                      <>
                        <FlagIcon className="size-3.5" weight="regular" />
                        Priority
                      </>
                    ) : (
                      <>
                        <span>{currentPriority.icon}</span>
                        {currentPriority.label}
                      </>
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-40 p-1">
                  {PRIORITY_OPTIONS.map((p) => (
                    <button
                      className={cn(
                        "flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-base-200",
                        p.color
                      )}
                      key={p.value}
                      onClick={() => {
                        setPriority(p.value);
                        setPriorityPopoverOpen(false);
                      }}
                      type="button"
                    >
                      <span>{p.icon}</span>
                      <span className="flex-1 text-left">{p.label}</span>
                      {p.value === priority && (
                        <CheckIcon className="size-3.5 shrink-0" />
                      )}
                    </button>
                  ))}
                </PopoverContent>
              </Popover>

              {/* Type */}
              <TaskTypeSelect
                className="border px-2.5 data-[size=default]:h-7"
                epicDisabled={Boolean(subtaskOf)}
                onChange={handleTypeChange}
                value={taskType}
              />

              {/* Tags */}
              <Popover onOpenChange={setTagPopoverOpen} open={tagPopoverOpen}>
                <PopoverTrigger asChild>
                  <button
                    aria-label={chipName(tagsText, "tags")}
                    className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs text-base-content/60 hover:bg-base-200 hover:text-base-content transition-colors"
                    type="button"
                  >
                    <TagIcon className="size-3.5" />
                    {selectedTags.length > 0 ? <span>{tagsText}</span> : "Tags"}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-52 p-2">
                  <Input
                    autoFocus
                    className="h-7 text-xs mb-2"
                    onChange={(e) => setTagSearch(e.target.value)}
                    placeholder="Search or create tag…"
                    value={tagSearch}
                  />
                  <div className="space-y-0.5 max-h-40 overflow-y-auto">
                    {filteredTags.map((t) => {
                      const selected = tagIds.includes(t.id);
                      return (
                        <button
                          className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-base-200"
                          key={t.id}
                          onClick={() =>
                            setTagIds((prev) =>
                              selected
                                ? prev.filter((id) => id !== t.id)
                                : [...prev, t.id]
                            )
                          }
                          type="button"
                        >
                          <span
                            className="size-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: t.color }}
                          />
                          <span className="flex-1 truncate text-left text-xs">
                            {t.name}
                          </span>
                          {selected && (
                            <CheckIcon className="size-3.5 text-primary shrink-0" />
                          )}
                        </button>
                      );
                    })}
                    {tagSearch && !exactTagMatch && (
                      <button
                        className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-xs text-primary hover:bg-base-200"
                        onClick={async () => {
                          const res = await createTag(
                            workspaceId,
                            tagSearch.trim()
                          );
                          if ("tag" in res) {
                            setAllTags((prev) => [...prev, res.tag]);
                            setTagIds((prev) => [...prev, res.tag.id]);
                            setTagSearch("");
                          }
                        }}
                        type="button"
                      >
                        <PlusIcon className="size-3.5" />
                        Create &ldquo;{tagSearch}&rdquo;
                      </button>
                    )}
                  </div>
                </PopoverContent>
              </Popover>
            </div>

            {/* Epic */}
            {/* A subtask never belongs to an epic. */}
            {taskType !== "epic" && !subtaskOf && (
              // biome-ignore lint/a11y/useSemanticElements: a fieldset would restyle the row; the group role names it the same way
              <div
                aria-labelledby={`${idBase}-epic`}
                className="flex items-center gap-2"
                role="group"
              >
                <span
                  className="text-base-content/60 text-xs"
                  id={`${idBase}-epic`}
                >
                  Epic
                </span>
                <EpicPicker
                  className="h-7"
                  onChange={setEpic}
                  value={epic}
                  workspaceId={workspaceId}
                />
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end border-t px-6 py-3 bg-base-200/30 shrink-0">
            <Button
              className="h-8 text-sm"
              disabled={loading || !title.trim()}
              onClick={handleSubmit}
              variant="default"
            >
              {loading
                ? "Creating…"
                : subtaskOf
                  ? "Create subtask"
                  : "Create Task"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ManageStatusesDialog
        listId={listId}
        onOpenChange={setManageStatusesOpen}
        onSaved={(updated) => {
          setLocalStatuses(updated);
          if (!updated.find((s) => s.id === statusId)) {
            setStatusId(
              landingStatusOf(updated, listId)?.id ?? updated[0]?.id ?? ""
            );
          }
        }}
        open={manageStatusesOpen}
        spaceId={spaceId}
        workspaceId={workspaceId}
      />
    </>
  );
}
