import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OrbitFetchError } from "./orbit-fetcher";
import { OrbitLoadError } from "./orbit-load-error";

function render(props: Parameters<typeof OrbitLoadError>[0]): string {
  return renderToStaticMarkup(createElement(OrbitLoadError, props));
}

describe("OrbitLoadError action", () => {
  it("a 404 with a back link offers the link and no Reload", () => {
    const html = render({
      backHref: "/orbit/workspaces",
      backLabel: "Back to workspaces",
      error: new OrbitFetchError(404),
    });

    expect(html).toContain("Not found.");
    expect(html).toContain('href="/orbit/workspaces"');
    expect(html).toContain("Back to workspaces");
    expect(html).not.toContain("Reload");
  });

  it("a 404 without a back link falls back to the overview, never Reload", () => {
    const html = render({ error: new OrbitFetchError(404) });

    expect(html).toContain('href="/orbit"');
    expect(html).toContain("Back to overview");
    expect(html).not.toContain("Reload");
  });

  it("401 and 403 keep Reload, even when a back link is passed", () => {
    for (const status of [401, 403]) {
      const html = render({
        backHref: "/orbit/tickets",
        backLabel: "Back to tickets",
        error: new OrbitFetchError(status),
      });

      expect(html).toContain("Reload");
      expect(html).not.toContain("Back to tickets");
    }
  });

  it("other errors offer Reload", () => {
    expect(render({ error: new OrbitFetchError(500) })).toContain("Reload");
    expect(render({ error: new Error("network down") })).toContain("Reload");
  });
});
