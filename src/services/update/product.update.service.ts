import { AppError } from "../../middleware/error.middleware.js";
import { CategoryModel, ProductModel } from "../../models/index.js";
import type { ProductStatus, UpdateProductInput } from "../../types/index.js";
import { slugifyCategoryName, toObjectId } from "../helper.js";
import { deletePrivateFile } from "../storage.service.js";

export async function updateSellerProduct(
  sellerId: string,
  productId: string,
  input: UpdateProductInput
) {
  const product = await ProductModel.findOne({
    _id: toObjectId(productId, "productId"),
    sellerId: toObjectId(sellerId, "sellerId"),
  }).select("+fileStorageKey +pendingFileStorageKey");

  if (!product) {
    throw new AppError(404, "Product not found or you do not own this product");
  }

  if (product.status === "archived") {
    throw new AppError(
      403,
      "Archived products cannot be edited. Contact an administrator if reactivation is needed."
    );
  }

  const wasApproved = product.status === "approved";
  const previousFileKey = product.fileStorageKey;
  const previousPendingKey = product.pendingFileStorageKey;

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
  if (input.fileStorageKey !== undefined) {
    if (wasApproved) {
      // Stage replacement files separately so existing paid buyers only receive Admin-approved assets
      product.pendingFileStorageKey = input.fileStorageKey;
    } else {
      product.fileStorageKey = input.fileStorageKey;
      product.pendingFileStorageKey = undefined;
    }
  }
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

  // Safely clean up superseded asset keys without destroying an approved live file
  if (input.fileStorageKey) {
    if (wasApproved) {
      if (
        previousPendingKey &&
        previousPendingKey !== input.fileStorageKey
      ) {
        await deletePrivateFile(previousPendingKey);
      }
    } else {
      if (previousFileKey && previousFileKey !== input.fileStorageKey) {
        await deletePrivateFile(previousFileKey);
      }
      if (
        previousPendingKey &&
        previousPendingKey !== input.fileStorageKey &&
        previousPendingKey !== previousFileKey
      ) {
        await deletePrivateFile(previousPendingKey);
      }
    }
  }

  const safeObj = product.toObject();
  const {
    fileStorageKey: _hidden,
    pendingFileStorageKey: _hiddenPending,
    ...publicFields
  } = safeObj;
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

  const objectId = toObjectId(productId, "productId");
  const existing = await ProductModel.findById(objectId)
    .select("+fileStorageKey +pendingFileStorageKey")
    .lean();

  if (!existing) {
    throw new AppError(404, "Product not found");
  }

  const updateFields: {
    status: ProductStatus;
    rejectionReason?: string;
    fileStorageKey?: string;
  } = { status };

  const unsetFields: Record<string, 1> = {};
  let supersededKeyToDelete: string | undefined;

  if (status === "rejected") {
    updateFields.rejectionReason = rejectionReason?.trim();
    if (existing.pendingFileStorageKey) {
      unsetFields.pendingFileStorageKey = 1;
      supersededKeyToDelete = existing.pendingFileStorageKey;
    }
  } else {
    unsetFields.rejectionReason = 1;
    if (status === "approved" && existing.pendingFileStorageKey) {
      updateFields.fileStorageKey = existing.pendingFileStorageKey;
      unsetFields.pendingFileStorageKey = 1;
      if (
        existing.fileStorageKey &&
        existing.fileStorageKey !== existing.pendingFileStorageKey
      ) {
        supersededKeyToDelete = existing.fileStorageKey;
      }
    } else if (status === "archived" && existing.pendingFileStorageKey) {
      unsetFields.pendingFileStorageKey = 1;
      supersededKeyToDelete = existing.pendingFileStorageKey;
    }
  }

  const updated = await ProductModel.findByIdAndUpdate(
    objectId,
    {
      $set: updateFields,
      ...(Object.keys(unsetFields).length > 0 ? { $unset: unsetFields } : {}),
    },
    { new: true, runValidators: true }
  )
    .select("-fileStorageKey -pendingFileStorageKey")
    .populate("categoryId", "name slug")
    .populate("sellerId", "name email sellerApplication.storeName")
    .lean();

  if (!updated) {
    throw new AppError(404, "Product not found");
  }

  if (supersededKeyToDelete) {
    await deletePrivateFile(supersededKeyToDelete);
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
    updates.slug = slugifyCategoryName(input.name);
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
