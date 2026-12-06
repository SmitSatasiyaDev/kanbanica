import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "./page";

const h = vi.hoisted(() => ({
  session: null as unknown,
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/authz", () => ({ getCurrentSession: async () => h.session }));
vi.mock("@/lib/setup", () => ({ redirectToSetupIfNeeded: async () => {} }));
vi.mock("@/lib/auth-config", () => ({
  getAuthMethods: async () => ({
    google: false,
    magicLink: true,
    passwordSignup: false,
    passwordReset: false,
    requiresEmailVerification: false,
  }),
}));
vi.mock("../_components/auth-form", () => ({ LoginFormFlat: () => null }));
vi.mock("../_components/watermark-background", () => ({
  WatermarkBackground: () => null,
}));

async function visit(next: string | string[] | undefined) {
  try {
    await LoginPage({ searchParams: Promise.resolve({ next }) });
  } catch (e) {
    return (e as Error).message;
  }
  return "rendered";
}

describe("/login with a session", () => {
  beforeEach(() => {
    h.session = { user: { id: "u1" } };
  });

  it("a signed-in visitor with next=/orbit/users goes to /post-auth?next=%2Forbit%2Fusers", async () => {
    expect(await visit("/orbit/users")).toBe(
      "REDIRECT:/post-auth?next=%2Forbit%2Fusers"
    );
  });

  it("next=//evil.com becomes /post-auth", async () => {
    expect(await visit("//evil.com")).toBe("REDIRECT:/post-auth");
  });

  it("next=/login is dropped", async () => {
    expect(await visit("/login")).toBe("REDIRECT:/post-auth");
  });

  it("an array next is dropped", async () => {
    expect(await visit(["/a", "/b"])).toBe("REDIRECT:/post-auth");
  });
});

describe("/login without a session", () => {
  it("renders the page", async () => {
    h.session = null;
    expect(await visit("/orbit/users")).toBe("rendered");
  });
});
