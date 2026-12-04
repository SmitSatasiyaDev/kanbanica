import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { and, eq, sql } from "drizzle-orm";
import { ADMIN_ROLE } from "@/config/platform";
import { account, session, user } from "@/db/schema";

// Pure helpers behind `pnpm create:admin` and `pnpm make:admin`. Kept apart
// from the scripts so tests can import them without a DATABASE_URL: the db
// handle is passed in, and `@/lib/db` is only imported as a type.
type Db = typeof import("@/lib/db").db;

export const CREATE_ADMIN_USAGE =
  "Usage: pnpm create:admin <email> --password-stdin [name]\n       pnpm create:admin <email> <password> [name]   (deprecated: the password shows up in shell history and the process list)";

export const ARGV_PASSWORD_WARNING =
  "Warning: passing the password as an argument exposes it in shell history and the process list. Pipe it in with --password-stdin instead.";

const PASSWORD_STDIN_FLAG = "--password-stdin";

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export type CreateAdminArgs = {
  email: string;
  password: string | null;
  passwordFromStdin: boolean;
  name: string;
};

export function parseCreateAdminArgs(
  argv: string[]
): CreateAdminArgs | { error: string } {
  const passwordFromStdin = argv.includes(PASSWORD_STDIN_FLAG);
  const positionals = argv.filter((arg) => arg !== PASSWORD_STDIN_FLAG);

  const [rawEmail, ...rest] = positionals;
  const email = rawEmail ? normalizeEmail(rawEmail) : "";
  if (!email) {
    return { error: CREATE_ADMIN_USAGE };
  }

  if (passwordFromStdin) {
    const [name = "Admin"] = rest;
    return { email, password: null, passwordFromStdin: true, name };
  }

  const [password, name = "Admin"] = rest;
  if (!password) {
    return { error: CREATE_ADMIN_USAGE };
  }
  return { email, password, passwordFromStdin: false, name };
}

// Reads the whole stream as UTF-8 and drops exactly one trailing newline, the
// one `echo`/`printf '...\n'` appends. Anything else is part of the password.
export async function readPasswordFromStdin(
  stream: NodeJS.ReadableStream
): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const password = Buffer.concat(chunks)
    .toString("utf8")
    .replace(/\r?\n$/, "");
  if (!password) {
    throw new Error("No password received on stdin.");
  }
  return password;
}

export const PASSWORD_STDIN_TTY_HINT =
  "--password-stdin reads the password from a pipe, but stdin is a terminal.\nExample: printf '%s\\n' \"$ADMIN_PASSWORD\" | pnpm create:admin <email> --password-stdin [name]";

// With --password-stdin and an interactive terminal, reading stdin would block
// silently until EOF. Refuse with a hint instead.
export function passwordStdinError(stdin: { isTTY?: boolean }): string | null {
  return stdin.isTTY ? PASSWORD_STDIN_TTY_HINT : null;
}

// A DrizzleQueryError's message ends with "params: ..." and its `params` hold
// the bound values, the new password hash included. Print only the query
// text and the database's own message, never the params.
export function describeCliError(error: unknown): string {
  if (!(error instanceof Error)) {
    return "Unknown error";
  }
  const withoutParams = (message: string) => message.split("\nparams:")[0];
  const message = withoutParams(error.message);
  if (error.cause instanceof Error) {
    return `${message}\n${withoutParams(error.cause.message)}`;
  }
  return message;
}

export async function upsertAdmin(
  db: Db,
  input: { email: string; password: string; name: string }
): Promise<{
  outcome: "created" | "updated";
  userId: string;
  emailFixed: boolean;
}> {
  const email = normalizeEmail(input.email);

  return await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: user.id, email: user.email })
      .from(user)
      .where(eq(sql`lower(${user.email})`, email));

    if (rows.length > 1) {
      throw new Error(
        `More than one account matches ${email} ignoring case. Rename or remove the duplicate first.`
      );
    }

    const hashed = await hashPassword(input.password);
    const now = new Date();
    const [existing] = rows;

    if (!existing) {
      const userId = randomUUID();
      await tx.insert(user).values({
        id: userId,
        email,
        name: input.name,
        emailVerified: true,
        role: ADMIN_ROLE,
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(account).values({
        id: randomUUID(),
        userId,
        accountId: userId,
        providerId: "credential",
        password: hashed,
        createdAt: now,
        updatedAt: now,
      });
      return { outcome: "created", userId, emailFixed: false };
    }

    // `emailVerified` so the account can sign in even when
    // `requireEmailVerification` is active (SMTP configured).
    await tx
      .update(user)
      .set({
        role: ADMIN_ROLE,
        emailVerified: true,
        email,
        updatedAt: now,
      })
      .where(eq(user.id, existing.id));

    // Upsert the CREDENTIAL account. Filtering on providerId matters: a user who
    // signed up with Google has a `google` account row, and writing the password
    // into that row would both corrupt it and leave password sign-in broken.
    const [existingAccount] = await tx
      .select({ id: account.id })
      .from(account)
      .where(
        and(
          eq(account.userId, existing.id),
          eq(account.providerId, "credential")
        )
      );

    if (existingAccount) {
      await tx
        .update(account)
        .set({ accountId: existing.id, password: hashed, updatedAt: now })
        .where(eq(account.id, existingAccount.id));
    } else {
      await tx.insert(account).values({
        id: randomUUID(),
        userId: existing.id,
        accountId: existing.id,
        providerId: "credential",
        password: hashed,
        createdAt: now,
        updatedAt: now,
      });
    }

    // The password changed: sign the user out everywhere, like the web reset.
    await tx.delete(session).where(eq(session.userId, existing.id));

    return {
      outcome: "updated",
      userId: existing.id,
      emailFixed: existing.email !== email,
    };
  });
}

export async function promoteToAdmin(
  db: Db,
  rawEmail: string
): Promise<{ email: string } | null> {
  const email = normalizeEmail(rawEmail);
  const [updated] = await db
    .update(user)
    .set({ role: ADMIN_ROLE, updatedAt: new Date() })
    .where(eq(sql`lower(${user.email})`, email))
    .returning({ email: user.email });
  return updated ?? null;
}
