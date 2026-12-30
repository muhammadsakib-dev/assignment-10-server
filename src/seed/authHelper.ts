import crypto from "node:crypto";
import mongoose from "mongoose";

export function resolveSeedPassword(envVarName: string): {
  password: string;
  generated: boolean;
} {
  const fromEnv = process.env[envVarName]?.trim();
  if (
    fromEnv &&
    fromEnv.length >= 6 &&
    /[A-Z]/.test(fromEnv) &&
    /[a-z]/.test(fromEnv)
  ) {
    return { password: fromEnv, generated: false };
  }
  const randomToken = crypto.randomBytes(4).toString("hex");
  return { password: `Pm${randomToken}Aa!`, generated: true };
}

export async function ensureBetterAuthCredentialAccount(
  userId: mongoose.Types.ObjectId,
  hashedPassword: string,
  now: Date
): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) return;

  await db
    .collection("users")
    .updateOne({ _id: userId }, { $set: { emailVerified: true } });

  const accounts = db.collection("account");
  const existingAccount = await accounts.findOne({
    userId,
    providerId: "credential",
  });

  if (!existingAccount) {
    await accounts.insertOne({
      accountId: userId.toString(),
      providerId: "credential",
      userId,
      password: hashedPassword,
      createdAt: now,
      updatedAt: now,
    });
  } else {
    await accounts.updateOne(
      { _id: existingAccount._id },
      { $set: { password: hashedPassword, updatedAt: now } }
    );
  }
}
