"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PaperPlaneTiltIcon, SignInIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
// SWAP(task-1): import from "@/lib/return-path" once Task 1 has merged.
import { postAuthUrl } from "@/lib/return-path-swap";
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
  const router = useRouter();
  const [sent, setSent] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [magicLoading, setMagicLoading] = useState(false);
  const [wrongPassword, setWrongPassword] = useState(false);

  const form = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
    mode: "onChange",
  });

  const { isSubmitting, isValid } = form.formState;
  const busy = isSubmitting || googleLoading || magicLoading;

  async function handleGoogleSignIn() {
    form.clearErrors("root");
    setWrongPassword(false);
    setGoogleLoading(true);
    try {
      await authClient.signIn.social({
        provider: "google",
        callbackURL: postAuthUrl(next),
      });
    } catch {
      form.setError("root", {
        message: "Failed to sign in with Google. Please try again.",
      });
      setGoogleLoading(false);
    }
  }

  async function sendMagicLink() {
    form.clearErrors("root");
    setWrongPassword(false);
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
      form.setError("root", {
        message: authClientErrorMessage(error),
      });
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
    form.clearErrors("root");
    setWrongPassword(false);

    if (!password) {
      form.setError("password", { message: "Enter your password" });
      return;
    }

    const { error } = await authClient.signIn.email({
      email,
      password,
      callbackURL: postAuthUrl(next),
    });
    if (error) {
      form.setError("root", {
        message: authErrorMessage(error.code, error.message),
      });
      setWrongPassword(error.code === "INVALID_EMAIL_OR_PASSWORD");
      return;
    }
    router.push(postAuthUrl(next));
    router.refresh();
  }

  return {
    wrongPassword,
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

function TermsNotice({ className = "" }: { className?: string }) {
  return (
    <p className={`text-center text-base-content/60 text-xs ${className}`}>
      By signing in you agree to our{" "}
      <a
        className="underline underline-offset-4 hover:text-base-content transition-colors"
        href="/terms"
      >
        Terms of Service
      </a>{" "}
      and{" "}
      <a
        className="underline underline-offset-4 hover:text-base-content transition-colors"
        href="/privacy"
      >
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
    wrongPassword,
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
                      className="text-xs text-base-content/60 underline underline-offset-4 hover:text-base-content transition-colors"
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

          {form.formState.errors.root && (
            <div className="flex flex-col gap-2">
              <Alert variant="destructive">
                <AlertDescription>
                  {form.formState.errors.root.message}
                </AlertDescription>
              </Alert>
              {wrongPassword && layout.wrongPasswordHint && (
                <p className="text-xs text-base-content/60">
                  {layout.wrongPasswordHint}
                </p>
              )}
            </div>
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
        </form>
      </Form>

      <TermsNotice className="pt-1" />
    </div>
  );
}
