import { describe, expect, it } from "vitest";
import type { CustomFieldRow } from "@/app/actions/custom-field";
import type { LinkSummary } from "@/lib/services/task-link-service";
import { filterTasks } from "./task-filter";

function makeField(overrides: Partial<CustomFieldRow>): CustomFieldRow {
  return {
    id: "field_1",
    workspaceId: "ws_1",
    spaceId: null,
    listId: null,
    name: "Field",
    slug: "field",
    description: null,
    placeholder: null,
    type: "TEXT",
    config: {},
    defaultValue: null,
    required: false,
    isArchived: false,
    archivedAt: null,
    orderIndex: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeTask(overrides: {
  title?: string;
  statusId?: string | null;
  priority?: string;
  assignees?: { userId: string }[];
  customFieldValues?: Record<string, unknown>;
  type?: string;
  externalRef?: string | null;
  linkSummary?: LinkSummary;
}) {
  return {
    title: overrides.title ?? "Untitled",
    statusId: overrides.statusId ?? null,
    priority: overrides.priority ?? "NONE",
    assignees: overrides.assignees ?? [],
    customFieldValues: overrides.customFieldValues,
    type: overrides.type,
    externalRef: overrides.externalRef,
    linkSummary: overrides.linkSummary,
  };
}

function makeSummary(overrides: Partial<LinkSummary>): LinkSummary {
  return {
    pullRequests: 0,
    prState: null,
    linkedTasks: 0,
    isDuplicate: false,
    duplicateOfNumber: null,
    ...overrides,
  };
}

describe("filterTasks — custom field search", () => {
  const severityField = makeField({
    id: "severity",
    name: "Severity",
    type: "SINGLE_SELECT",
    config: {
      options: [
        { id: "opt_critical", label: "Critical", color: "#EF4444" },
        { id: "opt_low", label: "Low" },
      ],
    },
  });
  const customerField = makeField({
    id: "customer",
    name: "Customer",
    type: "TEXT",
  });

  it("matches a task whose custom field value contains the search query", () => {
    const tasks = [
      makeTask({
        title: "Fix login bug",
        customFieldValues: { severity: "opt_critical" },
      }),
      makeTask({
        title: "Update docs",
        customFieldValues: { severity: "opt_low" },
      }),
    ];

    const result = filterTasks(
      tasks,
      {
        searchQuery: "critical",
        statusFilter: [],
        priorityFilter: [],
        assigneeFilter: [],
      },
      [severityField]
    );

    expect(result.map((t) => t.title)).toEqual(["Fix login bug"]);
  });

  it("matches a TEXT custom field's raw value", () => {
    const tasks = [
      makeTask({
        title: "Renew contract",
        customFieldValues: { customer: "Acme Corp" },
      }),
      makeTask({
        title: "Onboard client",
        customFieldValues: { customer: "Other Inc" },
      }),
    ];

    const result = filterTasks(
      tasks,
      {
        searchQuery: "acme",
        statusFilter: [],
        priorityFilter: [],
        assigneeFilter: [],
      },
      [customerField]
    );

    expect(result.map((t) => t.title)).toEqual(["Renew contract"]);
  });

  it("still matches on title when no custom field matches", () => {
    const tasks = [
      makeTask({ title: "Acme onboarding", customFieldValues: {} }),
    ];

    const result = filterTasks(
      tasks,
      {
        searchQuery: "acme",
        statusFilter: [],
        priorityFilter: [],
        assigneeFilter: [],
      },
      [customerField]
    );

    expect(result).toHaveLength(1);
  });
});

describe("filterTasks — card type and external ref", () => {
  const base = {
    searchQuery: "",
    statusFilter: [],
    priorityFilter: [],
    assigneeFilter: [],
  };

  it("typeFilter keeps matching types and treats a missing type as task", () => {
    const tasks = [
      makeTask({ title: "Crash on save", type: "bug" }),
      makeTask({ title: "Try a cache", type: "spike" }),
      makeTask({ title: "New export", type: "feature" }),
      makeTask({ title: "Plain work", type: "task" }),
      makeTask({ title: "Legacy row" }),
    ];

    const bugAndSpike = filterTasks(tasks, {
      ...base,
      typeFilter: ["bug", "spike"],
    });
    expect(bugAndSpike.map((t) => t.title)).toEqual([
      "Crash on save",
      "Try a cache",
    ]);

    const plainTasks = filterTasks(tasks, { ...base, typeFilter: ["task"] });
    expect(plainTasks.map((t) => t.title)).toEqual([
      "Plain work",
      "Legacy row",
    ]);
  });

  it("search matches the external ref", () => {
    const tasks = [
      makeTask({ title: "Fix login", externalRef: "GH-1042" }),
      makeTask({ title: "Update docs", externalRef: "JIRA-7" }),
      makeTask({ title: "No ref here", externalRef: null }),
    ];

    const byPart = filterTasks(tasks, { ...base, searchQuery: "gh-10" });
    expect(byPart.map((t) => t.title)).toEqual(["Fix login"]);

    const byOther = filterTasks(tasks, { ...base, searchQuery: "JIRA" });
    expect(byOther.map((t) => t.title)).toEqual(["Update docs"]);
  });

  it("no typeFilter changes nothing", () => {
    const tasks = [
      makeTask({ title: "A", type: "bug" }),
      makeTask({ title: "B" }),
    ];

    expect(filterTasks(tasks, base)).toHaveLength(2);
    expect(filterTasks(tasks, { ...base, typeFilter: [] })).toHaveLength(2);
  });
});

describe("filterTasks — link filter", () => {
  const base = {
    searchQuery: "",
    statusFilter: [],
    priorityFilter: [],
    assigneeFilter: [],
  };
  const tasks = [
    makeTask({
      title: "Has PR",
      linkSummary: makeSummary({ pullRequests: 2, prState: "open" }),
    }),
    makeTask({
      title: "Has related",
      linkSummary: makeSummary({ linkedTasks: 1 }),
    }),
    makeTask({
      title: "Is duplicate",
      linkSummary: makeSummary({
        isDuplicate: true,
        duplicateOfNumber: 4,
        linkedTasks: 1,
      }),
    }),
    makeTask({
      title: "Hidden original",
      linkSummary: makeSummary({ isDuplicate: true }),
    }),
    makeTask({ title: "Plain" }),
  ];
  const titles = (linkFilter: ("has_pr" | "has_links" | "duplicate")[]) =>
    filterTasks(tasks, { ...base, linkFilter }).map((t) => t.title);

  it("linkFilter has_pr, has_links and duplicate match the summary", () => {
    expect(titles(["has_pr"])).toEqual(["Has PR"]);
    expect(titles(["has_links"])).toEqual(["Has related", "Is duplicate"]);
    expect(titles(["duplicate"])).toEqual(["Is duplicate", "Hidden original"]);
    // Several picked options match when the task meets any of them.
    expect(titles(["has_pr", "duplicate"])).toEqual([
      "Has PR",
      "Is duplicate",
      "Hidden original",
    ]);
  });

  it("a task without a summary never matches a linkFilter", () => {
    expect(titles(["has_pr", "has_links", "duplicate"])).not.toContain("Plain");
    const onlyPlain = filterTasks([makeTask({ title: "Plain" })], {
      ...base,
      linkFilter: ["has_links"],
    });
    expect(onlyPlain).toEqual([]);
  });

  it("no linkFilter changes nothing", () => {
    expect(filterTasks(tasks, base)).toHaveLength(5);
    expect(filterTasks(tasks, { ...base, linkFilter: [] })).toHaveLength(5);
  });
});

describe("filterTasks — custom field filters", () => {
  it("applies a custom field filter as an additional AND condition", () => {
    const tasks = [
      makeTask({
        title: "A",
        priority: "HIGH",
        customFieldValues: { severity: "opt_critical" },
      }),
      makeTask({
        title: "B",
        priority: "HIGH",
        customFieldValues: { severity: "opt_low" },
      }),
    ];

    const result = filterTasks(tasks, {
      searchQuery: "",
      statusFilter: [],
      priorityFilter: ["HIGH"],
      assigneeFilter: [],
      customFieldFilters: {
        severity: {
          type: "SINGLE_SELECT",
          operator: "equals",
          value: "opt_critical",
        },
      },
    });

    expect(result.map((t) => t.title)).toEqual(["A"]);
  });
});
