import { hashPassword } from "better-auth/crypto";
import { connectDatabase, disconnectDatabase } from "../config/01-core/db.js";
import { env } from "../config/01-core/env.js";
import { logger } from "../config/01-core/logger.js";
import { UserModel } from "../models/index.js";
import {
  ensureBetterAuthCredentialAccount,
  resolveSeedPassword,
} from "./authHelper.js";

const DEFAULT_ADMIN_EMAIL = "admin@pixelmart.demo";
const DEFAULT_ADMIN_NAME = "PixelMart Admin";
const DEFAULT_ADMIN_IMAGE =
  "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=240&q=80";

async function runAdminSeed(): Promise<void> {
  await connectDatabase();

  const email = (env.SEED_ADMIN_EMAIL ?? DEFAULT_ADMIN_EMAIL).toLowerCase();
  const name = process.env.SEED_ADMIN_NAME?.trim() || DEFAULT_ADMIN_NAME;
  const { password, generated } = resolveSeedPassword("SEED_ADMIN_PASSWORD");
  const hashedPassword = await hashPassword(password);
  const now = new Date();

  const adminUser = await UserModel.findOneAndUpdate(
    { email },
    {
      $set: {
        role: "admin",
        accountStatus: "active",
      },
      $setOnInsert: {
        name,
        email,
        image: DEFAULT_ADMIN_IMAGE,
        bio: "PixelMart platform administrator overseeing marketplace governance, seller approvals, and asset moderation.",
        sellerApplication: { status: "none" },
        sellerVerification: { status: "unverified" },
        wishlist: [],
      },
    },
    { upsert: true, returnDocument: "after" }
  );

  if (!adminUser) {
    throw new Error(`Failed to create or update admin account for ${email}`);
  }

  await ensureBetterAuthCredentialAccount(adminUser._id, hashedPassword, now);

  logger.info(
    { email: adminUser.email, role: adminUser.role },
    "PixelMart Admin account ready"
  );

  process.stdout.write("\n=== PixelMart Admin Account Ready ===\n");
  process.stdout.write(`Name:     ${adminUser.name}\n`);
  process.stdout.write(`Email:    ${adminUser.email}\n`);
  process.stdout.write(`Role:     ${adminUser.role}\n`);
  process.stdout.write(`Status:   ${adminUser.accountStatus}\n`);
  process.stdout.write(
    `Password: ${password}${generated ? " (auto-generated)" : " (from SEED_ADMIN_PASSWORD)"}\n`
  );
  process.stdout.write("=====================================\n");

  await disconnectDatabase();
}

runAdminSeed().catch((err: unknown) => {
  logger.error({ err }, "Admin account seed failed");
  process.exit(1);
});
