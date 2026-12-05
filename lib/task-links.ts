// Card links and external links. Pure and client-safe: no database import.

// "blocks" and "blocked_by" live in task_dependency; "relates_to" and
// "duplicate_of" live in task_link.
export const LINK_TYPES = [
  "blocks",
  "blocked_by",
  "relates_to",
  "duplicate_of",
] as const;
export type LinkType = (typeof LINK_TYPES)[number];

export const TASK_LINK_KINDS = ["relates_to", "duplicate_of"] as const;
export type TaskLinkKind = (typeof TASK_LINK_KINDS)[number];

export const EXTERNAL_LINK_KINDS = [
  "pull_request",
  "branch",
  "commit",
  "url",
] as const;
export type ExternalLinkKind = (typeof EXTERNAL_LINK_KINDS)[number];

export const PR_STATES = ["open", "draft", "merged", "closed"] as const;
export type PrState = (typeof PR_STATES)[number];

export const MAX_TASK_LINKS_PER_TASK = 100;
export const MAX_EXTERNAL_LINKS_PER_TASK = 50;
export const EXTERNAL_URL_MAX_LENGTH = 2000;

export const LINK_SELF_ERROR = "A task can't be linked to itself.";
export const LINK_TARGET_NOT_FOUND = "Target task not found";
export const LINK_CROSS_WORKSPACE_ERROR =
  "Tasks in different workspaces can't be linked.";
// The text the existing addDependency action uses.
export const LINK_CYCLE_ERROR =
  "Adding this dependency would create a circular reference";
export const DUPLICATE_ALREADY_ERROR =
  "This task is already marked as a duplicate of another task. Unlink it first.";
export const DUPLICATE_CHAIN_ERROR =
  "That task is itself a duplicate. Link to the original task instead.";
export const DUPLICATE_HAS_DUPLICATES_ERROR =
  "This task has duplicates of its own, so it can't be marked as a duplicate.";
export const LINK_LIMIT_ERROR = "A task can have at most 100 links.";
export const EXTERNAL_URL_ERROR =
  "url must be an http or https URL of at most 2000 characters, with no user name or password.";
export const PR_STATE_KIND_ERROR = "state is only for pull_request links.";
export const MAX_EXTERNAL_TITLE_LENGTH = 200;
export const EXTERNAL_TITLE_ERROR = "title must be at most 200 characters.";
export const EXTERNAL_LINK_LIMIT_ERROR =
  "A task can have at most 50 external links.";
export const EXTERNAL_LINK_NOT_FOUND = "External link not found";

// A related pair is stored once, smaller id first, so (A, B) and (B, A) are
// one row. The order is the one Postgres gives with COLLATE "C" (the CHECK on
// task_link uses it): plain code-unit order, which is what `<` does on a
// string in JavaScript. Both writers (linkTasks and duplicateList) go through
// this function.
export function normalizeRelatedPair(
  a: string,
  b: string
): { taskId: string; targetTaskId: string } {
  return a < b
    ? { taskId: a, targetTaskId: b }
    : { taskId: b, targetTaskId: a };
}

// ─── External URLs ────────────────────────────────────────────────────────────

export type ParsedExternalUrl = {
  // Canonical for a recognized pull request, commit or branch; otherwise
  // `new URL(raw).toString()`.
  url: string;
  kind: ExternalLinkKind;
  provider: "github" | "gitlab" | null;
  // Shown on the card, derived from the url: `owner/repo#12`,
  // `owner/repo@abc1234`, `owner/repo:branch`, `group/proj!7`, or host + path.
  label: string;
  // The provider's own key for the object (`owner/repo#12`,
  // `owner/repo@<full sha>`, `owner/repo:branch`, `group/proj!7`), the same
  // value a webhook carries. The repo or project path and the sha are
  // lowercased (both providers match them case-insensitively, and webhooks
  // send the canonical case), so one object is one key whatever case was typed;
  // a branch name keeps its case. `url` and `label` keep the case as typed.
  // Null for a plain url.
  externalId: string | null;
};

type Recognized = {
  provider: "github" | "gitlab";
  kind: Exclude<ExternalLinkKind, "url">;
  url: string;
  label: string;
  externalId: string;
};

const GITHUB_HOSTS = new Set(["github.com", "www.github.com"]);
const GITLAB_HOSTS = new Set(["gitlab.com", "www.gitlab.com"]);

// Pages of one pull request or merge request that name the same object.
const GITHUB_PR_TAIL = /^(?:\/(?:files|commits|checks))?\/?$/u;
const GITLAB_MR_TAIL = /^(?:\/(?:diffs|commits|pipelines|changes))?\/?$/u;

// Plain groups, not named ones: the tsconfig target (ES2017) has no named
// capture groups. Group order is noted on each pattern.

// owner, repo, number, tail
const GITHUB_PR = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(\/.*)?$/u;
// owner, repo, sha
const GITHUB_COMMIT = /^\/([^/]+)\/([^/]+)\/commit\/([0-9a-fA-F]{4,64})\/?$/u;
// owner, repo, branch name
const GITHUB_BRANCH = /^\/([^/]+)\/([^/]+)\/tree\/(.+?)\/?$/u;
// project path, number, tail
const GITLAB_MR = /^\/(.+?)\/-\/merge_requests\/(\d+)(\/.*)?$/u;
// project path, sha
const GITLAB_COMMIT = /^\/(.+?)\/-\/commit\/([0-9a-fA-F]{4,64})\/?$/u;
// project path, branch name
const GITLAB_BRANCH = /^\/(.+?)\/-\/tree\/(.+?)\/?$/u;

function recognizeGithub(path: string): Recognized | null {
  const base = "https://github.com";
  const pr = GITHUB_PR.exec(path);
  if (pr && GITHUB_PR_TAIL.test(pr[4] ?? "")) {
    const [, owner, repo, n] = pr;
    const key = `${owner}/${repo}#${n}`;
    return {
      provider: "github",
      kind: "pull_request",
      url: `${base}/${owner}/${repo}/pull/${n}`,
      label: key,
      externalId: key.toLowerCase(),
    };
  }
  const commit = GITHUB_COMMIT.exec(path);
  if (commit) {
    const [, owner, repo, sha] = commit;
    return {
      provider: "github",
      kind: "commit",
      url: `${base}/${owner}/${repo}/commit/${sha}`,
      label: `${owner}/${repo}@${sha.slice(0, 7)}`,
      externalId: `${owner}/${repo}@${sha}`.toLowerCase(),
    };
  }
  const branch = GITHUB_BRANCH.exec(path);
  if (branch) {
    const [, owner, repo, name] = branch;
    return {
      provider: "github",
      kind: "branch",
      url: `${base}/${owner}/${repo}/tree/${name}`,
      label: `${owner}/${repo}:${name}`,
      // The repo path is case-insensitive; a branch name is not.
      externalId: `${owner}/${repo}`.toLowerCase() + `:${name}`,
    };
  }
  return null;
}

function recognizeGitlab(path: string): Recognized | null {
  const base = "https://gitlab.com";
  const mr = GITLAB_MR.exec(path);
  if (mr && GITLAB_MR_TAIL.test(mr[3] ?? "")) {
    const [, project, n] = mr;
    return {
      provider: "gitlab",
      kind: "pull_request",
      url: `${base}/${project}/-/merge_requests/${n}`,
      label: `${project}!${n}`,
      externalId: `${project}!${n}`.toLowerCase(),
    };
  }
  const commit = GITLAB_COMMIT.exec(path);
  if (commit) {
    const [, project, sha] = commit;
    return {
      provider: "gitlab",
      kind: "commit",
      url: `${base}/${project}/-/commit/${sha}`,
      label: `${project}@${sha.slice(0, 7)}`,
      externalId: `${project}@${sha}`.toLowerCase(),
    };
  }
  const branch = GITLAB_BRANCH.exec(path);
  if (branch) {
    const [, project, name] = branch;
    return {
      provider: "gitlab",
      kind: "branch",
      url: `${base}/${project}/-/tree/${name}`,
      label: `${project}:${name}`,
      externalId: project.toLowerCase() + `:${name}`,
    };
  }
  return null;
}

function recognize(parsed: URL): Recognized | null {
  const host = parsed.hostname.toLowerCase();
  if (GITHUB_HOSTS.has(host)) {
    return recognizeGithub(parsed.pathname);
  }
  if (GITLAB_HOSTS.has(host)) {
    return recognizeGitlab(parsed.pathname);
  }
  return null;
}

// Host and path without the scheme, a leading "www." or a trailing slash.
function hostAndPath(parsed: URL): string {
  const host = parsed.hostname.replace(/^www\./u, "");
  const path = parsed.pathname.replace(/\/+$/u, "");
  return `${host}${path}`;
}

// A link as the caller typed it: http or https only, at most 2000 characters,
// no user name or password. Recognized GitHub and GitLab pull request, commit
// and branch URLs are made canonical (no query, fragment, trailing slash or
// `/files`-style tab), so every form of one object is one url; any other
// address is kept as `new URL(raw).toString()`. Null when the value is not
// acceptable.
export function parseExternalUrl(raw: string): ParsedExternalUrl | null {
  const text = raw.trim();
  if (text.length === 0 || text.length > EXTERNAL_URL_MAX_LENGTH) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return null;
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    return null;
  }

  const found = recognize(parsed);
  const result: ParsedExternalUrl = found
    ? {
        url: found.url,
        kind: found.kind,
        provider: found.provider,
        label: found.label,
        externalId: found.externalId,
      }
    : {
        url: parsed.toString(),
        kind: "url",
        provider: null,
        label: hostAndPath(parsed),
        externalId: null,
      };
  return result.url.length > EXTERNAL_URL_MAX_LENGTH ? null : result;
}

// The label for a stored link, computed on read. When the url does not read as
// the stored kind (a caller named the kind by hand), it is host and path.
export function externalLinkLabel(url: string, kind: ExternalLinkKind): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const found = recognize(parsed);
  return found && found.kind === kind ? found.label : hostAndPath(parsed);
}
