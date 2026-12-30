import { hashPassword } from "better-auth/crypto";
import type mongoose from "mongoose";
import { CategoryModel, UserModel } from "../models/index.js";
import { ensureBetterAuthCredentialAccount } from "./authHelper.js";

export interface DemoCategorySeed {
  name: string;
  slug: string;
  description: string;
}

export interface DemoSellerSeed {
  key: "seller1" | "seller2" | "seller3";
  name: string;
  email: string;
  image: string;
  phone: string;
  bio: string;
  storeName: string;
  storeDescription: string;
  portfolioUrl: string;
  verificationDocUrl: string;
}

export interface DemoBuyerSeed {
  name: string;
  email: string;
  image: string;
  phone: string;
  bio: string;
}

export const DEMO_CATEGORIES: readonly DemoCategorySeed[] = [
  {
    name: "UI Kits",
    slug: "ui-kits",
    description:
      "Design systems, Figma component libraries, and responsive UI foundations.",
  },
  {
    name: "Website Templates",
    slug: "website-templates",
    description:
      "Production-ready Next.js, Tailwind CSS, and landing page templates.",
  },
  {
    name: "Source Code",
    slug: "source-code",
    description:
      "Full-stack starter kits, API boilerplates, and reusable software modules.",
  },
  {
    name: "Illustrations",
    slug: "illustrations",
    description:
      "Editorial vector art, isometric scenes, and brand illustration packs.",
  },
  {
    name: "Icon Packs",
    slug: "icon-packs",
    description:
      "Pixel-aligned SVG icon sets crafted for modern web and mobile interfaces.",
  },
  {
    name: "E-Books",
    slug: "ebooks",
    description:
      "Practical engineering handbooks, architecture guides, and design playbooks.",
  },
];

export const DEMO_SELLERS: readonly DemoSellerSeed[] = [
  {
    key: "seller1",
    name: "Aarav Sen",
    email: "aarav.seller@pixelmart.demo",
    image:
      "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=240&q=80",
    phone: "+8801711000101",
    bio: "Principal product designer crafting accessible Figma design systems and B2B dashboard UI kits.",
    storeName: "Atelier UI Studio",
    storeDescription:
      "Token-driven Figma design systems, SaaS dashboards, and interface component kits.",
    portfolioUrl: "https://atelierui.example.com",
    verificationDocUrl: "https://atelierui.example.com/verify",
  },
  {
    key: "seller2",
    name: "Nadia Rahman",
    email: "nadia.seller@pixelmart.demo",
    image:
      "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=240&q=80",
    phone: "+8801711000102",
    bio: "Full-stack TypeScript architect building clean Next.js templates and scalable backend starter kits.",
    storeName: "Northstar Codeworks",
    storeDescription:
      "Production Next.js App Router templates, Express API starters, and TypeScript toolkits.",
    portfolioUrl: "https://northstarcode.example.com",
    verificationDocUrl: "https://northstarcode.example.com/verify",
  },
  {
    key: "seller3",
    name: "Farhan Karim",
    email: "farhan.seller@pixelmart.demo",
    image:
      "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=240&q=80",
    phone: "+8801711000103",
    bio: "Brand illustrator, iconographer, and technical author publishing crisp visual assets and guides.",
    storeName: "Kinetik Foundry",
    storeDescription:
      "Scalable SVG icon libraries, editorial vector illustrations, and concise developer handbooks.",
    portfolioUrl: "https://kinetikfoundry.example.com",
    verificationDocUrl: "https://kinetikfoundry.example.com/verify",
  },
];

export const DEMO_BUYERS: readonly DemoBuyerSeed[] = [
  {
    name: "Sadia Islam",
    email: "sadia.buyer@pixelmart.demo",
    image:
      "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=240&q=80",
    phone: "+8801722000201",
    bio: "Frontend engineer curating clean UI systems and starter kits for client projects.",
  },
  {
    name: "Tanvir Ahmed",
    email: "tanvir.buyer@pixelmart.demo",
    image:
      "https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=240&q=80",
    phone: "+8801722000202",
    bio: "Indie SaaS founder shipping web applications rapidly with vetted digital assets.",
  },
  {
    name: "Mehnaz Chowdhury",
    email: "mehnaz.buyer@pixelmart.demo",
    image:
      "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=240&q=80",
    phone: "+8801722000203",
    bio: "Design lead and technical writer investing in high-craft component kits and icons.",
  },
];

export async function ensureDemoCategories(): Promise<
  Map<string, mongoose.Types.ObjectId>
> {
  const categoryIdBySlug = new Map<string, mongoose.Types.ObjectId>();
  for (const cat of DEMO_CATEGORIES) {
    const doc = await CategoryModel.findOneAndUpdate(
      { slug: cat.slug },
      {
        $setOnInsert: {
          name: cat.name,
          slug: cat.slug,
          description: cat.description,
          isActive: true,
        },
      },
      { upsert: true, returnDocument: "after" }
    );
    if (!doc) {
      throw new Error(`Failed to create or load category ${cat.slug}`);
    }
    categoryIdBySlug.set(cat.slug, doc._id);
  }
  return categoryIdBySlug;
}

export async function ensureDemoUsers(demoPassword: string) {
  const hashedPassword = await hashPassword(demoPassword);
  const now = new Date();
  const approvedAt = new Date(now.getTime() - 100 * 86_400_000);
  const submittedAt = new Date(now.getTime() - 102 * 86_400_000);

  const sellersByKey = new Map<
    DemoSellerSeed["key"],
    { _id: mongoose.Types.ObjectId; email: string }
  >();

  for (const seller of DEMO_SELLERS) {
    const doc = await UserModel.findOneAndUpdate(
      { email: seller.email.toLowerCase() },
      {
        $setOnInsert: {
          name: seller.name,
          email: seller.email.toLowerCase(),
          image: seller.image,
          role: "seller",
          accountStatus: "active",
          phone: seller.phone,
          bio: seller.bio,
          sellerApplication: {
            status: "approved",
            storeName: seller.storeName,
            storeDescription: seller.storeDescription,
            portfolioUrl: seller.portfolioUrl,
            submittedAt,
            reviewedAt: approvedAt,
          },
          sellerVerification: {
            status: "verified",
            documentUrl: seller.verificationDocUrl,
            notes: "Verified PixelMart creator studio",
            submittedAt,
            reviewedAt: approvedAt,
          },
          wishlist: [],
        },
      },
      { upsert: true, returnDocument: "after" }
    );
    if (!doc) {
      throw new Error(`Failed to create or load seller ${seller.email}`);
    }
    await ensureBetterAuthCredentialAccount(doc._id, hashedPassword, now);
    sellersByKey.set(seller.key, { _id: doc._id, email: doc.email });
  }

  const buyers: Array<{ _id: mongoose.Types.ObjectId; email: string }> = [];
  for (const buyer of DEMO_BUYERS) {
    const doc = await UserModel.findOneAndUpdate(
      { email: buyer.email.toLowerCase() },
      {
        $setOnInsert: {
          name: buyer.name,
          email: buyer.email.toLowerCase(),
          image: buyer.image,
          role: "buyer",
          accountStatus: "active",
          phone: buyer.phone,
          bio: buyer.bio,
          sellerApplication: { status: "none" },
          sellerVerification: { status: "unverified" },
          wishlist: [],
        },
      },
      { upsert: true, returnDocument: "after" }
    );
    if (!doc) {
      throw new Error(`Failed to create or load buyer ${buyer.email}`);
    }
    await ensureBetterAuthCredentialAccount(doc._id, hashedPassword, now);
    buyers.push({ _id: doc._id, email: doc.email });
  }

  return { sellersByKey, buyers };
}
