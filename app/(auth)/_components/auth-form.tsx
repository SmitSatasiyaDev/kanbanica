"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PaperPlaneTiltIcon, SignInIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { GoogleIcon } from "@/components/common/google-icon";
import { PasswordInput } from "@/components/common/password-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { authClient } from "@/lib/auth-client";
import type { AuthMethods } from "@/lib/auth-config";
import { authClientErrorMessage, authErrorMessage } from "@/lib/auth-errors";
import { loginFormLayout } from "@/lib/login-form-layout";
import { postAuthUrl } from "@/lib/return-path";
import { SentPanel } from "./sent-panel";

const schema = z.object({
  email: z.string().email("Enter a valid email address"),
  password: z.string().optional(),
});
type FormData = z.infer<typeof schema>;

/**
 * `next` is the already-sanitized return path from `/login` (never a raw query
 * value). Every sign-in route hands it to `/post-auth`, which decides where
 * the person lands.
 */
function useLoginForm(next: string | null) {
  const [sent, setSent] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [magicLoading, setMagicLoading] = useState(false);
  // Kept outside react-hook-form on purpose: a form-level error marks the form
  // invalid, which disabled "Sign in" and dropped keyboard focus after a
  // failed attempt.
  const [failure, setFailure] = useState<{
    message: string;
    wrongPassword: boolean;
  } | null>(null);

  const form = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
    mode: "onChange",
  });

  // Editing either field clears a stale failure.
  useEffect(() => {
    const subscription = form.watch(() => setFailure(null));
    return () => subscription.unsubscribe();
  }, [form]);

  const { isSubmitting, isValid } = form.formState;
  const busy = isSubmitting || googleLoading || magicLoading;

  async function handleGoogleSignIn() {
    setFailure(null);
    setGoogleLoading(true);
    try {
      await authClient.signIn.social({
        provider: "google",
        callbackURL: postAuthUrl(next),
      });
    } catch {
      setFailure({
        message: "Failed to sign in with Google. Please try again.",
        wrongPassword: false,
      });
      setGoogleLoading(false);
    }
  }

  async function sendMagicLink() {
    setFailure(null);
    const email = form.getValues("email");
    const parsedEmail = z.string().email().safeParse(email);
    if (!parsedEmail.success) {
      form.setError("email", { message: "Enter a valid email address" });
      return;
    }

    setMagicLoading(true);
    const { error } = await authClient.signIn.magicLink({
      email,
      callbackURL: postAuthUrl(next),
      errorCallbackURL: "/login",
    });
    setMagicLoading(false);

    if (error) {
      setFailure({
        message: authClientErrorMessage(error),
        wrongPassword: false,
      });
      form.setFocus("email");
      return;
    }
    setSent(true);
    toast.success("Magic link sent!", {
      description: "Check your inbox to sign in.",
    });
  }

  async function resendEmail(): Promise<string | null> {
    const { error } = await authClient.signIn.magicLink({
      email: form.getValues("email"),
      callbackURL: postAuthUrl(next),
      errorCallbackURL: "/login",
    });
    if (error) {
      return authClientErrorMessage(error);
    }
    toast.success("Email sent", { description: "Check your inbox." });
    return null;
  }

  function resetToNewEmail() {
    form.reset({ email: "", password: "" });
    setSent(false);
  }

  async function onSubmit({ email, password }: FormData) {
    setFailure(null);

    if (!password) {
      form.setError("password", { message: "Enter your password" });
      return;
    }

    // On success Better Auth follows `callbackURL` itself (a full page load),
    // so nothing navigates from here.
    const { error } = await authClient.signIn.email({
      email,
      password,
      callbackURL: postAuthUrl(next),
    });
    if (error) {
      setFailure({
        message: authErrorMessage(error.code, error.message),
        wrongPassword: error.code === "INVALID_EMAIL_OR_PASSWORD",
      });
      // The button is disabled while the request runs, which drops focus when
      // it was clicked. Put it back where the person retries.
      form.setFocus("password");
    }
  }

  return {
    failure,
    sent,
    setSent,
    googleLoading,
    magicLoading,
    busy,
    form,
    isSubmitting,
    isValid,
    handleGoogleSignIn,
    sendMagicLink,
    resendEmail,
    resetToNewEmail,
    onSubmit,
  };
}

// 24px tall hit area (WCAG 2.5.8) and the repo's keyboard focus ring.
const LINK_CLASS =
  "inline-block rounded-sm py-1 underline underline-offset-4 transition-colors hover:text-base-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100";

function TermsNotice({ className = "" }: { className?: string }) {
  return (
    <p className={`text-center text-base-content/60 text-xs ${className}`}>
      By signing in you agree to our{" "}
      <a className={LINK_CLASS} href="/terms">
        Terms of Service
      </a>{" "}
      and{" "}
      <a className={LINK_CLASS} href="/privacy">
        Privacy Policy
      </a>
      .
    </p>
  );
}

// ── Flat (inline) form — used inside the modal page layout ─────────────────────

export function LoginFormFlat({
  methods,
  next,
}: {
  methods: AuthMethods;
  next: string | null;
}) {
  const layout = loginFormLayout(methods);
  const {
    failure,
    sent,
    setSent,
    googleLoading,
    magicLoading,
    busy,
    form,
    isSubmitting,
    isValid,
    handleGoogleSignIn,
    sendMagicLink,
    resendEmail,
    resetToNewEmail,
    onSubmit,
  } = useLoginForm(next);

  if (sent) {
    return (
      <SentPanel
        email={form.getValues("email")}
        onDifferentEmail={resetToNewEmail}
        onResend={resendEmail}
        onTryAgain={() => setSent(false)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {layout.google && (
        <>
          <Button
            className="w-full gap-2 rounded-lg h-11 text-base-content border-base-300 disabled:opacity-60"
            disabled={busy}
            onClick={handleGoogleSignIn}
            type="button"
            variant="outline"
          >
            {googleLoading ? (
              <Spinner className="size-4" />
            ) : (
              <GoogleIcon className="size-4" />
            )}
            {googleLoading ? "Connecting…" : "Continue with Google"}
          </Button>

          <div className="flex items-center gap-3">
            <Separator className="flex-1" />
            <span className="text-base-content/60 text-xs">
              or continue with email
            </span>
            <Separator className="flex-1" />
          </div>
        </>
      )}

      <Form {...form}>
        <form
          className="flex flex-col gap-4"
          onSubmit={form.handleSubmit(onSubmit)}
        >
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-sm font-semibold text-base-content">
                  Email address
                </FormLabel>
                <FormControl>
                  <Input
                    autoComplete="email"
                    className="h-11 rounded-lg text-base-content font-medium"
                    placeholder="you@example.com"
                    type="email"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <div className="flex items-center justify-between">
                  <FormLabel className="text-sm font-semibold text-base-content">
                    Password
                  </FormLabel>
                  {layout.forgotPassword && (
                    <Link
                      className={`${LINK_CLASS} text-xs text-base-content/60`}
                      href="/forgot-password"
                    >
                      Forgot password?
                    </Link>
                  )}
                </div>
                <FormControl>
                  <PasswordInput
                    autoComplete="current-password"
                    className="h-11 rounded-lg text-base-content font-medium"
                    placeholder="Enter your password"
                    {...field}
                    value={field.value ?? ""}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          {failure && (
            <Alert variant="destructive">
              <AlertDescription>
                {failure.message}
                {failure.wrongPassword && layout.wrongPasswordHint && (
                  <span className="mt-1 block text-xs text-base-content/70">
                    {layout.wrongPasswordHint}
                  </span>
                )}
              </AlertDescription>
            </Alert>
          )}

          <Button
            className="w-full gap-2 h-11 rounded-lg text-sm font-semibold shadow-sm disabled:opacity-100 disabled:bg-base-200 disabled:text-base-content/60 disabled:shadow-none"
            disabled={!isValid || busy}
            type="submit"
          >
            {isSubmitting ? (
              <>
                <Spinner className="size-4" />
                Signing in…
              </>
            ) : (
              <>
                <SignInIcon className="size-4" />
                Sign in
              </>
            )}
          </Button>

          {/* Magic link is the secondary path wherever it can be delivered. */}
          {layout.magicLinkButton && (
            <Button
              className="w-full gap-2 h-10 rounded-lg text-sm font-medium"
              disabled={busy}
              onClick={sendMagicLink}
              type="button"
              variant="ghost"
            >
              {magicLoading ? (
                <Spinner className="size-4" />
              ) : (
                <PaperPlaneTiltIcon className="size-4" />
              )}
              {magicLoading ? "Sending…" : "Email me a magic link instead"}
            </Button>
          )}

          {layout.adminResetNote && (
            <p className="text-center text-xs text-base-content/70">
              {layout.adminResetNote}
            </p>
          )}
        </form>
      </Form>

      <TermsNotice className="pt-1" />
    </div>
  );
}
