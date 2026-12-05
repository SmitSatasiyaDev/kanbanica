"use client";

import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import TextAlign from "@tiptap/extension-text-align";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import * as React from "react";
import { LINK_OPTIONS } from "@/lib/tiptap-link";

/**
 * A template body shown as text that cannot be edited, so a project can see
 * what its cards would start with before it makes a template of its own. It
 * reads the same nodes the description editor writes.
 */
export function TemplateBodyPreview({
  body,
  label,
}: {
  body: unknown;
  /** Names the region for screen readers. */
  label: string;
}) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        bulletList: { keepMarks: true },
        orderedList: { keepMarks: true },
        link: LINK_OPTIONS,
      }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TaskList,
      TaskItem.configure({ nested: true }),
    ],
    content: (body as object) ?? "",
    editable: false,
    editorProps: {
      attributes: { class: "tiptap-content outline-none" },
    },
    immediatelyRender: false,
  });

  return (
    <section
      aria-label={label}
      className="max-h-80 overflow-y-auto rounded-md border border-base-300 bg-base-100 px-4 py-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100"
    >
      <EditorContent editor={editor} />
    </section>
  );
}
