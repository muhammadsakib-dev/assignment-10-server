import { connectDatabase, disconnectDatabase } from "./config/db.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { CategoryModel, UserModel } from "./models/index.js";

const DEFAULT_CATEGORIES = [
  {
    name: "Website Templates",
    slug: "website-templates",
    description: "Production-ready Next.js, React, and landing page templates.",
  },
  {
    name: "UI Kits",
    slug: "ui-kits",
    description: "Design systems, component libraries, and Figma UI kits.",
  },
  {
    name: "Source Code",
    slug: "source-code",
    description: "Full-stack boilerplates, SaaS starter kits, and modules.",
  },
  {
    name: "Graphics & Illustrations",
    slug: "graphics-illustrations",
    description: "Vector packs, 3D renders, icons, and brand illustrations.",
  },
  {
    name: "E-Books & Guides",
    slug: "ebooks-guides",
    description: "Technical handbooks, design playbooks, and digital guides.",
  },
  {
    name: "Presentation Templates",
    slug: "presentation-templates",
    description: "Pitch decks, product demos, and agency slide decks.",
  },
] as const;

async function runSeed(): Promise<void> {
  await connectDatabase();

  for (const cat of DEFAULT_CATEGORIES) {
    await CategoryModel.findOneAndUpdate(
      { slug: cat.slug },
      { $setOnInsert: { ...cat, isActive: true } },
      { upsert: true }
    );
  }
  logger.info(
    { count: DEFAULT_CATEGORIES.length },
    "Default PixelMart categories seeded"
  );

  // Optionally promote an existing registered user to Admin via SEED_ADMIN_EMAIL
  if (env.SEED_ADMIN_EMAIL) {
    const email = env.SEED_ADMIN_EMAIL.toLowerCase();
    const promoted = await UserModel.findOneAndUpdate(
      { email },
      { $set: { role: "admin", accountStatus: "active" } },
      { new: true }
    );

    if (promoted) {
      logger.info({ email }, "Promoted existing user to Admin role");
    } else {
      logger.warn(
        { email },
        "SEED_ADMIN_EMAIL user not found yet; register via Better Auth first then re-run seed"
      );
    }
  }

  await disconnectDatabase();
}

runSeed().catch((err: unknown) => {
  logger.error({ err }, "Database seed failed");
  process.exit(1);
});
