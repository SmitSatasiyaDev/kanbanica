import { describe, expect, it } from "vitest";
import {
  autoDetectMapping,
  buildMappableFields,
  customFieldTargetKey,
  FIXED_MAPPABLE_FIELDS,
  IGNORE_TARGET,
  IMPORT_FIELD_KEYS,
} from "@/lib/import-export/column-mapping";

describe("autoDetectMapping", () => {
  it("matches common header variants to fixed fields", () => {
    const mapping = autoDetectMapping(
      [
        "Task Name",
        "Description",
        "Status",
        "Priority",
        "Assignee",
        "Due Date",
        "Tags",
      ],
      []
    );
    expect(mapping["Task Name"]).toBe("title");
    expect(mapping.Description).toBe("description");
    expect(mapping.Status).toBe("status");
    expect(mapping.Priority).toBe("priority");
    expect(mapping.Assignee).toBe("assignees");
    expect(mapping["Due Date"]).toBe("dueDateEnd");
    expect(mapping.Tags).toBe("tags");
  });

  it("is case-insensitive and tolerant of separators", () => {
    const mapping = autoDetectMapping(["TASK_NAME", "due-date"], []);
    expect(mapping.TASK_NAME).toBe("title");
    expect(mapping["due-date"]).toBe("dueDateEnd");
  });

  it("maps a header matching a custom field's name by exact name match", () => {
    const mapping = autoDetectMapping(
      ["Title", "Customer Type"],
      [{ id: "field-1", name: "Customer Type" }]
    );
    expect(mapping["Customer Type"]).toBe(customFieldTargetKey("field-1"));
  });

  it("falls back to IGNORE_TARGET for unrecognized headers", () => {
    const mapping = autoDetectMapping(["Some Random Column"], []);
    expect(mapping["Some Random Column"]).toBe(IGNORE_TARGET);
  });

  it("never maps two headers to the same target", () => {
    const mapping = autoDetectMapping(["Title", "Task Name"], []);
    const targets = Object.values(mapping).filter((t) => t !== IGNORE_TARGET);
    expect(new Set(targets).size).toBe(targets.length);
  });

  it.each(["Title", "Task", "Task Name", "Task Title", "Name"])(
    "maps %s to Title",
    (header) => {
      const mapping = autoDetectMapping([header], []);
      expect(mapping[header]).toBe("title");
    }
  );

  it.each(["Type", "type", "Task Type", "issue_type", "CARD-TYPE"])(
    "import maps a Type column case-insensitively (%s)",
    (header) => {
      expect(autoDetectMapping([header], [])[header]).toBe("type");
    }
  );

  it("a Type header does not steal the Title mapping", () => {
    const mapping = autoDetectMapping(["Task", "Task Type"], []);
    expect(mapping.Task).toBe("title");
    expect(mapping["Task Type"]).toBe("type");
  });

  it("offers Type as a mappable fixed field, not required", () => {
    expect(IMPORT_FIELD_KEYS).toContain("type");
    expect(FIXED_MAPPABLE_FIELDS).toContainEqual({
      key: "type",
      label: "Type",
      required: false,
    });
  });

  it("does not auto-map ambiguous/person-related headers to Title", () => {
    const mapping = autoDetectMapping(
      [
        "Job Title",
        "Position",
        "Role",
        "Designation",
        "Employee Title",
        "Summary",
        "Subject",
      ],
      []
    );
    expect(mapping["Job Title"]).toBe(IGNORE_TARGET);
    expect(mapping.Position).toBe(IGNORE_TARGET);
    expect(mapping.Role).toBe(IGNORE_TARGET);
    expect(mapping.Designation).toBe(IGNORE_TARGET);
    expect(mapping["Employee Title"]).toBe(IGNORE_TARGET);
    expect(mapping.Summary).toBe(IGNORE_TARGET);
    expect(mapping.Subject).toBe(IGNORE_TARGET);
  });
});

describe("buildMappableFields", () => {
  it("includes the fixed fields plus one entry per custom field", () => {
    const fields = buildMappableFields([
      { id: "f1", name: "Customer Type", required: true },
    ]);
    expect(fields.some((f) => f.key === "title" && f.required)).toBe(true);
    expect(
      fields.some((f) => f.key === customFieldTargetKey("f1") && f.required)
    ).toBe(true);
  });
});
