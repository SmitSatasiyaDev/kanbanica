import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(__dirname, "channel-message-list.tsx"),
  "utf8"
);

describe("channel message list", () => {
  it("does not transition colors on the message row or the file card", () => {
    // `transition-colors` animates the text color the row and card pass down
    // and their background, so a theme flip leaves the old text color on a
    // card that has not caught up (light text on a light card).
    expect(source).not.toMatch(/transition-colors|transition-\[background/u);
  });

  it("sets the file name color from a token and keeps the card inside its row", () => {
    expect(source).toMatch(/truncate font-medium text-base-content"/u);
    expect(source).toContain("flex max-w-full items-center");
  });

  it("gives the file name its full text on hover", () => {
    expect(source).toContain("title={att.fileName}");
  });
});
