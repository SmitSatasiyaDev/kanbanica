import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");

const COPY_FILES = [
  "app/(auth)/login/code/actions.ts",
  "app/(auth)/login/code/page.tsx",
  "app/(auth)/_components/sent-panel.tsx",
  "app/(auth)/_components/sign-in-code-form.tsx",
  "lib/otp-input.ts",
  "lib/auth-code.ts",
  "lib/auth-errors.ts",
  "lib/auth-disabled-paths.ts",
  "app/(auth)/login/code/actions.test.ts",
];

const FALSE_CLAIMS = [
  "from the email",
  "code we sent to",
  "Didn't receive the code?",
  "emailed alongside",
  "emailed together",
  "emailed with the magic link",
  "and emails with the magic link",
  "carries both the sign-in link and the code",
  "retire the emailed code",
  "The same email carries a",
];

describe("sign-in wording", () => {
  it("the code-entry label names where the code comes from", () => {
    expect(read("app/(auth)/_components/sign-in-code-form.tsx")).toContain(
      "Enter the 6-digit code shown where you opened the link"
    );
  });

  it("no file claims the code is emailed", () => {
    for (const file of COPY_FILES) {
      const source = read(file);
      for (const claim of FALSE_CLAIMS) {
        expect(source, `${file} contains "${claim}"`).not.toContain(claim);
      }
    }
  });

  it("the code page explains an invite-only refusal", () => {
    const page = read("app/(auth)/login/code/page.tsx");
    expect(page).toContain("This browser has no invitation for this email");
    expect(page).toContain("SIGNUP_INVITE_ONLY_CODE");
  });
});
