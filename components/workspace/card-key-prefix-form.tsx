"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { setCardKeyPrefixAction } from "@/app/actions/git-integration";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";

interface CardKeyPrefixFormProps {
  /** The saved prefix, or null when the workspace has none. */
  initialPrefix: string | null;
  workspaceId: string;
}

/** The workspace's card key prefix (KAN in KAN-123). The server trims and
 * uppercases it, so the field shows capitals as you type and the saved value is
 * whatever the action returns. */
export function CardKeyPrefixForm({
  workspaceId,
  initialPrefix,
}: CardKeyPrefixFormProps) {
  const router = useRouter();
  const inputId = useId();
  const errorId = useId();
  const [pending, startTransition] = useTransition();
  const [saved, setSaved] = useState(initialPrefix ?? "");
  const [value, setValue] = useState(initialPrefix ?? "");
  const [error, setError] = useState<string | null>(null);

  const unchanged = value.trim().toUpperCase() === saved;

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await setCardKeyPrefixAction(
        workspaceId,
        value.trim() === "" ? null : value
      );
      if ("error" in result) {
        setError(result.error);
        return;
      }
      const next = result.prefix ?? "";
      setSaved(next);
      setValue(next);
      toast.success(next ? "Card key prefix saved" : "Card key prefix cleared");
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="normal-case tracking-normal text-base font-semibold">
          Card keys
        </CardTitle>
        <CardDescription>
          Cards get keys like KAN-123. Put a key in a branch name or pull
          request to link it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="max-w-md space-y-5" onSubmit={handleSave}>
          <div className="space-y-2">
            <Label htmlFor={inputId}>Card key prefix</Label>
            <Input
              aria-describedby={error ? errorId : undefined}
              aria-invalid={error ? true : undefined}
              autoCapitalize="characters"
              autoComplete="off"
              className="font-mono uppercase placeholder:normal-case"
              id={inputId}
              maxLength={50}
              onChange={(e) => {
                // Raw text in state, capitals by CSS: uppercasing the value
                // moves the caret to the end when you type mid-string.
                setValue(e.target.value);
                setError(null);
              }}
              placeholder="KAN"
              spellCheck={false}
              value={value}
            />
            {error ? (
              <p className="text-error text-xs" id={errorId} role="alert">
                {error}
              </p>
            ) : (
              <p className="text-base-content/60 text-xs">
                Leave it empty to turn card keys off.
              </p>
            )}
          </div>
          <Button
            className="gap-2"
            disabled={pending || unchanged}
            type="submit"
          >
            {pending && <Spinner className="size-4" />}
            Save changes
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
