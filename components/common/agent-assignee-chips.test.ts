import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentAssigneeChips } from "@/components/common/agent-assignee-chips";
import type { AgentChipData } from "@/lib/agent-chips";

const chip = (n: number): AgentChipData => ({
  agentId: `a${n}`,
  name: `Agent ${n}`,
  ended: false,
  working: null,
});

const render = (agents: AgentChipData[], max?: number) =>
  renderToStaticMarkup(
    React.createElement(AgentAssigneeChips, { agents, max })
  );

// The button holds the avatars; `-space-x-*` puts a negative end margin on every
// child but the last, so the last child must be an avatar, never the hidden text
// a screen reader reads (a trailing one clips the avatar and the focus ring).
function buttonChildren(html: string): string[] {
  const start = html.indexOf('aria-label="Agents on this task"');
  const open = html.indexOf(">", start) + 1;
  const close = html.indexOf("</button>", open);
  const inner = html.slice(open, close);
  // Top-level spans of the button, split on the avatar and sr-only roots.
  return inner.split(/(?=<span class="(?:relative flex shrink-0|sr-only))/u);
}

describe("AgentAssigneeChips", () => {
  it.each([1, 3])(
    "keeps an avatar as the last child of the button with %s agent(s)",
    (count) => {
      const children = buttonChildren(
        render(
          Array.from({ length: count }, (_, i) => chip(i + 1)),
          3
        )
      ).filter(Boolean);
      expect(children.length).toBe(count + 1);
      expect(children[0]).toContain('class="sr-only"');
      for (const avatar of children.slice(1)) {
        expect(avatar).toContain("relative flex shrink-0");
      }
    }
  );

  it("describes every agent in the hidden text", () => {
    const html = render([chip(1), chip(2), chip(3)], 2);
    expect(html).toContain("Agent 1; Agent 2; Agent 3");
  });
});
