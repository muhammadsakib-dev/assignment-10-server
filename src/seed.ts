import { connectDatabase, disconnectDatabase } from "./config/01-core/db.js";
import { env } from "./config/01-core/env.js";
import { logger } from "./config/01-core/logger.js";
import { UserModel } from "./models/index.js";

async function runSeed(): Promise<void> {
  await connectDatabase();

  // Optionally promote an existing registered user to Admin via SEED_ADMIN_EMAIL
  if (env.SEED_ADMIN_EMAIL) {
    const email = env.SEED_ADMIN_EMAIL.toLowerCase();
    const promoted = await UserModel.findOneAndUpdate(
      { email },
      { $set: { role: "admin", accountStatus: "active" } },
      { returnDocument: "after" }
    );

    if (promoted) {
      logger.info({ email }, "Promoted existing user to Admin role");
    } else {
      logger.warn(
        { email },
        "SEED_ADMIN_EMAIL user not found yet; register via Better Auth first then re-run seed"
      );
    }
  } else {
    logger.info("SEED_ADMIN_EMAIL is not configured; skipping Admin promotion");
  }

  await disconnectDatabase();
}

runSeed().catch((err: unknown) => {
  logger.error({ err }, "Database utility failed");
  process.exit(1);
});
