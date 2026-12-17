import { AppError } from "../../middleware/error.middleware.js";
import { CategoryModel, ProductModel } from "../../models/index.js";
import type { CreateProductInput } from "../../types/index.js";
import { generateUniqueSlug, toObjectId } from "../helper.js";

export async function createSellerProduct(
  sellerId: string,
  input: CreateProductInput
) {
  const categoryObjectId = toObjectId(input.categoryId, "categoryId");
  const category = await CategoryModel.findOne({
    _id: categoryObjectId,
    isActive: true,
  }).lean();

  if (!category) {
    throw new AppError(400, "Selected category does not exist or is inactive");
  }

  if (
    typeof input.discountPrice === "number" &&
    input.discountPrice >= input.regularPrice
  ) {
    throw new AppError(
      400,
      "Discount price must be strictly lower than regular price"
    );
  }

  const product = await ProductModel.create({
    name: input.name,
    slug: generateUniqueSlug(input.name),
    categoryId: categoryObjectId,
    sellerId: toObjectId(sellerId, "sellerId"),
    shortDescription: input.shortDescription,
    fullDescription: input.fullDescription,
    thumbnail: input.thumbnail,
    previewImages: input.previewImages,
    fileStorageKey: input.fileStorageKey,
    fileType: input.fileType.toUpperCase(),
    fileSize: input.fileSize,
    regularPrice: input.regularPrice,
    discountPrice: input.discountPrice,
    tags: input.tags,
    // Always enforce Pending status on creation; sellers cannot self-approve
    status: "pending",
  });

  const safeProduct = product.toObject();
  const { fileStorageKey: _hidden, ...publicFields } = safeProduct;
  return publicFields;
}

export async function createAdminCategory(input: {
  name: string;
  description?: string;
}) {
  const slug = input.name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-");

  const existing = await CategoryModel.findOne({ slug }).lean();
  if (existing) {
    throw new AppError(409, "A category with this name already exists");
  }

  return CategoryModel.create({
    name: input.name,
    slug,
    description: input.description,
    isActive: true,
  });
}
