import { describe, expect, it } from "vitest";
import { avatarPreviewUrl } from "./avatar-preview-url";

describe("avatarPreviewUrl", () => {
  it("uses the url the user route returns", () => {
    expect(avatarPreviewUrl({ url: "/api/files/avatars/u/a.webp" })).toBe(
      "/api/files/avatars/u/a.webp"
    );
  });

  it("turns the storage key the agent route returns into a file url", () => {
    expect(avatarPreviewUrl({ image: "avatars/agents/a1/b.webp" })).toBe(
      "/api/files/avatars/agents/a1/b.webp"
    );
  });

  it("prefers url when both are present", () => {
    expect(avatarPreviewUrl({ url: "/x", image: "y" })).toBe("/x");
  });

  it("returns null when there is nothing usable", () => {
    expect(avatarPreviewUrl({})).toBeNull();
    expect(avatarPreviewUrl({ url: "", image: "" })).toBeNull();
    expect(avatarPreviewUrl({ error: "Upload failed" })).toBeNull();
    expect(avatarPreviewUrl(null)).toBeNull();
    expect(avatarPreviewUrl("nope")).toBeNull();
  });
});
