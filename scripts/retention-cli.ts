import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });
dotenv.config();

import { getEnv } from "../src/lib/config";
import { closeAllPools, getPool } from "../src/lib/db";
import { runCustomerDataRetention } from "../src/lib/booking/retention";

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run") || args.includes("-n");

  const env = getEnv();
  const pool = getPool(env.databaseUrl);

  try {
    const result = await runCustomerDataRetention(pool, {
      dryRun,
      triggerSource: "CLI",
      triggeredByLabel: "retention-cli",
    });

    console.log(
      JSON.stringify(
        {
          mode: dryRun ? "DRY_RUN" : "EXECUTE",
          ...result,
        },
        null,
        2,
      ),
    );
  } finally {
    await closeAllPools();
  }
}

main().catch((err) => {
  console.error("[retention-cli] Failed:", err);
  process.exit(1);
});
