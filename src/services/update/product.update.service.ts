import fs from "node:fs";
import { AppError } from "../../middleware/error.middleware.js";
import { CategoryModel, ProductModel } from "../../models/index.js";
import type { ProductStatus, UpdateProductInput } from "../../types/index.js";
import { resolvePrivateFilePath, toObjectId } from "../helper.js";

export async function updateSellerProduct(
  sellerId: string,
  productId: string,
  input: UpdateProductInput
) {
  const product = await ProductModel.findOne({
    _id: toObjectId(productId, "productId"),
    sellerId: toObjectId(sellerId, "sellerId"),
  }).select("+fileStorageKey");

  if (!product) {
    throw new AppError(404, "Product not found or you do not own this product");
  }

  if (product.status === "archived") {
    throw new AppError(
      403,
      "Archived products cannot be edited. Contact an administrator if reactivation is needed."
    );
  }

  const previousFileKey = product.fileStorageKey;

  if (input.categoryId) {
    const categoryObjectId = toObjectId(input.categoryId, "categoryId");
    const cat = await CategoryModel.findOne({
      _id: categoryObjectId,
      isActive: true,
    }).lean();
    if (!cat) {
      throw new AppError(400, "Selected category does not exist or is inactive");
    }
    product.categoryId = categoryObjectId;
  }

  const nextRegularPrice =
    input.regularPrice !== undefined ? input.regularPrice : product.regularPrice;
  const nextDiscountPrice =
    input.discountPrice === null
      ? undefined
      : input.discountPrice !== undefined
        ? input.discountPrice
        : product.discountPrice;

  if (
    typeof nextDiscountPrice === "number" &&
    nextDiscountPrice >= nextRegularPrice
  ) {
    throw new AppError(
      400,
      "Discount price must be strictly lower than regular price"
    );
  }

  // Any storefront-visible, pricing, category, or file change requires Admin re-approval
  const hasMaterialChange =
    input.name !== undefined ||
    input.shortDescription !== undefined ||
    input.fullDescription !== undefined ||
    input.thumbnail !== undefined ||
    input.previewImages !== undefined ||
    input.regularPrice !== undefined ||
    input.discountPrice !== undefined ||
    input.fileStorageKey !== undefined ||
    input.categoryId !== undefined;

  if (input.name !== undefined) product.name = input.name;
  if (input.shortDescription !== undefined)
    product.shortDescription = input.shortDescription;
  if (input.fullDescription !== undefined)
    product.fullDescription = input.fullDescription;
  if (input.thumbnail !== undefined) product.thumbnail = input.thumbnail;
  if (input.previewImages !== undefined)
    product.previewImages = input.previewImages;
  if (input.fileStorageKey !== undefined)
    product.fileStorageKey = input.fileStorageKey;
  if (input.fileType !== undefined)
    product.fileType = input.fileType.toUpperCase();
  if (input.fileSize !== undefined) product.fileSize = input.fileSize;
  if (input.tags !== undefined) product.tags = input.tags;

  product.regularPrice = nextRegularPrice;
  product.discountPrice = nextDiscountPrice;

  // Material edits require Admin re-approval
  if (hasMaterialChange) {
    product.status = "pending";
    product.rejectionReason = undefined;
  }

  await product.save();

  // Safely clean up the superseded local file when a new digital file was uploaded
  if (
    input.fileStorageKey &&
    previousFileKey &&
    previousFileKey !== input.fileStorageKey
  ) {
    try {
      const oldPath = resolvePrivateFilePath(previousFileKey);
      if (fs.existsSync(oldPath)) {
        await fs.promises.unlink(oldPath);
      }
    } catch {
      // Non-fatal cleanup miss for superseded local file
    }
  }

  const safeObj = product.toObject();
  const { fileStorageKey: _hidden, ...publicFields } = safeObj;
  return publicFields;
}

export async function adminUpdateProductStatus(
  productId: string,
  status: Exclude<ProductStatus, "pending">,
  rejectionReason?: string
) {
  if (status === "rejected" && (!rejectionReason || !rejectionReason.trim())) {
    throw new AppError(
      400,
      "A rejection reason is required when rejecting a product"
    );
  }

  const updateFields: {
    status: ProductStatus;
    rejectionReason?: string;
  } = { status };

  const unsetFields: Record<string, 1> = {};

  if (status === "rejected") {
    updateFields.rejectionReason = rejectionReason?.trim();
  } else {
    unsetFields.rejectionReason = 1;
  }

  const updated = await ProductModel.findByIdAndUpdate(
    toObjectId(productId, "productId"),
    {
      $set: updateFields,
      ...(Object.keys(unsetFields).length > 0 ? { $unset: unsetFields } : {}),
    },
    { new: true, runValidators: true }
  )
    .populate("categoryId", "name slug")
    .populate("sellerId", "name email sellerApplication.storeName")
    .lean();

  if (!updated) {
    throw new AppError(404, "Product not found");
  }

  return updated;
}

export async function adminUpdateCategory(
  categoryId: string,
  input: { name?: string; description?: string; isActive?: boolean }
) {
  const updates: Record<string, unknown> = {};
  if (input.name !== undefined) {
    updates.name = input.name;
    updates.slug = input.name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, "")
      .replace(/\s+/g, "-");
  }
  if (input.description !== undefined) updates.description = input.description;
  if (input.isActive !== undefined) updates.isActive = input.isActive;

  const updated = await CategoryModel.findByIdAndUpdate(
    toObjectId(categoryId, "categoryId"),
    { $set: updates },
    { new: true, runValidators: true }
  ).lean();

  if (!updated) {
    throw new AppError(404, "Category not found");
  }

  return updated;
}
