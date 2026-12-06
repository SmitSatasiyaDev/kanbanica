import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// There is no DOM test setup in this repo, so the dialog's failure handling is
// pinned in its source, as components/orbit/orbit-consistency.test.ts does for
// the other Orbit components.
const source = readFileSync(
  join(process.cwd(), "components/orbit/user-actions.tsx"),
  "utf8"
);

// The body of UserPasswordButton's submit function.
const submit = source.slice(
  source.indexOf("async function submit(event"),
  source.indexOf("return (", source.indexOf("async function submit(event"))
);

describe("the Set password dialog", () => {
  it("calls the action inside try/catch/finally", () => {
    expect(submit).toContain("try {");
    expect(submit).toContain("await setUserPasswordAction(data)");
    expect(submit).toContain("} catch");
    expect(submit).toContain("} finally {");
  });

  it("always leaves the saving state, so the fields and Cancel come back", () => {
    const finallyBlock = submit.slice(submit.indexOf("} finally {"));
    expect(finallyBlock).toContain("setSaving(false)");
  });

  it("shows a message when the action throws, and keeps the dialog open", () => {
    const catchBlock = submit.slice(
      submit.indexOf("} catch"),
      submit.indexOf("} finally {")
    );
    expect(catchBlock).toContain("Couldn't set the password. Try again.");
    expect(catchBlock).toContain("setError(");
    expect(catchBlock).not.toContain("changeOpen(false)");
  });
});
