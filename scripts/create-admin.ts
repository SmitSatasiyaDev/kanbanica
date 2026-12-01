import { existsSync } from "node:fs";
import {
  ARGV_PASSWORD_WARNING,
  describeCliError,
  parseCreateAdminArgs,
  passwordStdinError,
  readPasswordFromStdin,
  upsertAdmin,
} from "./admin-cli";

if (existsSync(".env")) {
  process.loadEnvFile();
}

async function main() {
  const args = parseCreateAdminArgs(process.argv.slice(2));

  if ("error" in args) {
    console.error(args.error);
    process.exit(1);
  }

  let password: string;
  if (args.passwordFromStdin) {
    const stdinError = passwordStdinError(process.stdin);
    if (stdinError) {
      console.error(stdinError);
      process.exit(1);
    }
    password = await readPasswordFromStdin(process.stdin);
  } else {
    console.warn(ARGV_PASSWORD_WARNING);
    password = args.password ?? "";
  }

  const { db } = await import("@/lib/db");

  const result = await upsertAdmin(db, {
    email: args.email,
    password,
    name: args.name,
  });

  if (result.outcome === "created") {
    console.log(`✓ Admin user created: ${args.email} (name: "${args.name}")`);
    console.log("  Login at /admin/login with the password you provided.");
  } else {
    console.log(
      `✓ Existing user ${args.email} promoted to admin with new password. All of their sessions were signed out.`
    );
  }
  if (result.emailFixed) {
    console.log("  (stored email lowercased)");
  }
  process.exit(0);
}

main().catch((error) => {
  console.error("Failed:", describeCliError(error));
  process.exit(1);
});
