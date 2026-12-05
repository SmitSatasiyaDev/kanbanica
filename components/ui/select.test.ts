import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Select, SelectItem } from "./select";

function render(item: React.ReactElement) {
  return renderToStaticMarkup(
    createElement(Select, { value: "a", onValueChange: () => undefined }, item)
  );
}

describe("SelectItem description", () => {
  it("names the option by its label and describes it by the help line", () => {
    const html = render(
      createElement(SelectItem, { value: "a", description: "Help text" }, "Label")
    );
    const labelledBy = html.match(/aria-labelledby="([^"]+)"/)?.[1];
    const describedBy = html.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(labelledBy).toBeTruthy();
    expect(describedBy).toBeTruthy();
    expect(labelledBy).not.toBe(describedBy);
    expect(html).toContain(`id="${labelledBy}">Label</span>`);
    expect(html).toContain(`id="${describedBy}">Help text</span>`);
  });

  it("adds no aria naming attributes without a description", () => {
    const html = render(createElement(SelectItem, { value: "a" }, "Label"));
    expect(html).not.toContain("aria-labelledby");
    expect(html).not.toContain("aria-describedby");
    expect(html).not.toContain('id="');
  });
});
