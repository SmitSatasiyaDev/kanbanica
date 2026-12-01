import { existsSync } from "node:fs";
import { promoteToAdmin } from "./admin-cli";

if (existsSync(".env")) {
  process.loadEnvFile();
}

async function main() {
  const rawEmail = process.argv[2];
  if (!rawEmail) {
    console.error("Usage: pnpm make:admin <email>");
    process.exit(1);
  }

  const { db } = await import("@/lib/db");

  const updated = await promoteToAdmin(db, rawEmail);

  if (!updated) {
    console.error(`No user found with email: ${rawEmail}`);
    process.exit(1);
  }

  console.log(`${updated.email} is now an Orbit admin.`);
  process.exit(0);
}

main().catch((error) => {
  console.error("Failed:", error);
  process.exit(1);
});
