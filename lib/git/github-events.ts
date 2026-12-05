// Parses the GitHub webhook payloads the receiver acts on. Pure and client-safe:
// no database import. Everything read from a payload is untrusted text from a
// sender who holds the webhook secret, so each field is type-checked and capped
// here and nowhere else.

// A pull request whose own `updated_at` is older than this is a replay of an
// old delivery. The delivery log keeps ids for 8 days, one more than this, so a
// pull request event replayed after the purge is stale. A branch `create` event
// carries no event time, so it is never stale; its effect is idempotent.
export const STALE_EVENT_MS = 7 * 86_400_000;

const MAX_TITLE_LENGTH = 500;
const MAX_BODY_LENGTH = 65_536;
const MAX_BRANCH_LENGTH = 255;
const MAX_REPO_LENGTH = 200;

export const PULL_REQUEST_ACTIONS = [
  "opened",
  "reopened",
  "edited",
  "ready_for_review",
  "converted_to_draft",
  "closed",
] as const;
export type PullRequestAction = (typeof PULL_REQUEST_ACTIONS)[number];

export type GithubPullRequestEvent = {
  kind: "pull_request";
  action: PullRequestAction;
  // Lowercased `owner/name`, and the case GitHub sent (for URLs).
  repo: string;
  repoDisplay: string;
  number: number;
  // At most 500 characters.
  title: string;
  // At most 65536 characters.
  body: string;
  headRef: string;
  draft: boolean;
  merged: boolean;
  // `pull_request.state` is closed (merged or not).
  closed: boolean;
  // The branch the pull request merges into, and the repository's default
  // branch; null when the payload has none.
  baseRef: string | null;
  defaultBranch: string | null;
  // The head branch lives in another repository (a fork, or a deleted fork).
  forkHead: boolean;
};

export type GithubBranchEvent = {
  kind: "branch_created";
  repo: string;
  repoDisplay: string;
  branch: string;
};

export type ParsedGithubEvent =
  | { kind: "ping" }
  | { kind: "ignored"; reason: "event" | "action" | "stale" }
  | GithubPullRequestEvent
  | GithubBranchEvent;

const IGNORED_ACTION = { kind: "ignored", reason: "action" } as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

// At most `max` characters, never cutting a surrogate pair in half.
function truncate(text: string, max: number): string {
  return text.length <= max ? text : [...text].slice(0, max).join("");
}

// `repository.full_name` as sent, or null when it is missing or odd.
function repoDisplayOf(payload: unknown): string | null {
  const name = asString(asRecord(asRecord(payload)?.repository)?.full_name);
  return name && name.length <= MAX_REPO_LENGTH ? name : null;
}

// The lowercased `repository.full_name` of a payload, or null.
export function payloadRepo(payload: unknown): string | null {
  return repoDisplayOf(payload)?.toLowerCase() ?? null;
}

// A branch name git itself would accept: no whitespace or control characters.
function validBranch(ref: unknown): ref is string {
  return (
    typeof ref === "string" &&
    ref.length > 0 &&
    ref.length <= MAX_BRANCH_LENGTH &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: this is the check
    !/[\s\u0000-\u001f\u007f]/u.test(ref)
  );
}

function isPullRequestAction(action: unknown): action is PullRequestAction {
  return (
    typeof action === "string" &&
    (PULL_REQUEST_ACTIONS as readonly string[]).includes(action)
  );
}

function parsePullRequest(
  payload: unknown,
  receivedAt: Date
): ParsedGithubEvent {
  const root = asRecord(payload);
  const action = root?.action;
  if (!isPullRequestAction(action)) {
    return IGNORED_ACTION;
  }
  const repoDisplay = repoDisplayOf(payload);
  const pr = asRecord(root?.pull_request);
  const head = asRecord(pr?.head);
  const headRef = asString(head?.ref);
  const number = pr?.number;
  if (
    repoDisplay === null ||
    pr === null ||
    headRef === null ||
    typeof number !== "number" ||
    !Number.isSafeInteger(number) ||
    number < 1
  ) {
    return IGNORED_ACTION;
  }

  // The pull request's own update time is the event time. A missing or
  // unreadable one counts as stale: a real delivery always has it.
  const updatedAt = Date.parse(asString(pr.updated_at) ?? "");
  if (
    Number.isNaN(updatedAt) ||
    receivedAt.getTime() - updatedAt > STALE_EVENT_MS
  ) {
    return { kind: "ignored", reason: "stale" };
  }

  const repo = repoDisplay.toLowerCase();
  const headRepo = asString(asRecord(head?.repo)?.full_name);
  return {
    kind: "pull_request",
    action,
    repo,
    repoDisplay,
    number,
    title: truncate(asString(pr.title) ?? "", MAX_TITLE_LENGTH),
    body: truncate(asString(pr.body) ?? "", MAX_BODY_LENGTH),
    headRef,
    draft: pr.draft === true,
    merged: pr.merged === true,
    closed: pr.state === "closed" || action === "closed",
    baseRef: asString(asRecord(pr.base)?.ref),
    defaultBranch: asString(
      asRecord(asRecord(root)?.repository)?.default_branch
    ),
    forkHead: headRepo === null || headRepo.toLowerCase() !== repo,
  };
}

function parseCreate(payload: unknown): ParsedGithubEvent {
  const root = asRecord(payload);
  const repoDisplay = repoDisplayOf(payload);
  // A create payload has no event time (`pushed_at` is the last push to any
  // branch), so it is never stale: the delivery claim and the body hash stop a
  // replay inside the window, and the effect is idempotent.
  if (
    root?.ref_type !== "branch" ||
    repoDisplay === null ||
    !validBranch(root.ref)
  ) {
    return IGNORED_ACTION;
  }
  return {
    kind: "branch_created",
    repo: repoDisplay.toLowerCase(),
    repoDisplay,
    branch: root.ref,
  };
}

// Maps one delivery (`X-GitHub-Event` plus its JSON body) to what the receiver
// does with it. `receivedAt` is when the request arrived.
export function parseGithubEvent(
  eventName: string,
  payload: unknown,
  receivedAt: Date
): ParsedGithubEvent {
  switch (eventName) {
    case "ping":
      return { kind: "ping" };
    case "pull_request":
      return parsePullRequest(payload, receivedAt);
    case "create":
      return parseCreate(payload);
    default:
      return { kind: "ignored", reason: "event" };
  }
}
