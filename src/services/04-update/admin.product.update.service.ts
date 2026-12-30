import { AppError } from "../../middleware/error.middleware.js";
import { CategoryModel, OrderModel, ProductModel } from "../../models/index.js";
import type { ProductStatus } from "../../types/index.js";
import { slugifyCategoryName, toObjectId } from "../01-shared/helper.js";
import { deletePrivateFile } from "../01-shared/storage.service.js";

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
    .select(
      "+fileStorageKey +pendingFileStorageKey +pendingFileType +pendingFileSize"
    )
    .lean();

  if (!existing) {
    throw new AppError(404, "Product not found");
  }

  const updateFields: {
    status: ProductStatus;
    rejectionReason?: string;
    fileStorageKey?: string;
    fileType?: string;
    fileSize?: string;
  } = { status };

  const unsetFields: Record<string, 1> = {};
  const keysToDelete = new Set<string>();

  if (status === "rejected") {
    updateFields.rejectionReason = rejectionReason?.trim();

    if (existing.pendingFileStorageKey) {
      unsetFields.pendingFileStorageKey = 1;
      unsetFields.pendingFileType = 1;
      unsetFields.pendingFileSize = 1;
      keysToDelete.add(existing.pendingFileStorageKey);
    }

    // Only verified PAID orders protect an existing approved file; abandoned pending orders cannot block rejection cleanup
    const hasPaidOrders = Boolean(
      existing.fileStorageKey &&
        (await OrderModel.exists({
          paymentStatus: "paid",
          "items.productId": objectId,
        }))
    );

    if (existing.fileStorageKey && !hasPaidOrders) {
      unsetFields.fileStorageKey = 1;
      keysToDelete.add(existing.fileStorageKey);
    }
  } else {
    unsetFields.rejectionReason = 1;

    if (status === "approved") {
      if (!existing.pendingFileStorageKey && !existing.fileStorageKey) {
        throw new AppError(
          400,
          "Cannot approve this product because its previous file was deleted on rejection. The seller must upload a new file first."
        );
      }

      if (existing.pendingFileStorageKey) {
        updateFields.fileStorageKey = existing.pendingFileStorageKey;
        if (existing.pendingFileType) {
          updateFields.fileType = existing.pendingFileType;
        }
        if (existing.pendingFileSize) {
          updateFields.fileSize = existing.pendingFileSize;
        }
        unsetFields.pendingFileStorageKey = 1;
        unsetFields.pendingFileType = 1;
        unsetFields.pendingFileSize = 1;
        if (
          existing.fileStorageKey &&
          existing.fileStorageKey !== existing.pendingFileStorageKey
        ) {
          keysToDelete.add(existing.fileStorageKey);
        }
      }
    } else if (status === "archived" && existing.pendingFileStorageKey) {
      unsetFields.pendingFileStorageKey = 1;
      unsetFields.pendingFileType = 1;
      unsetFields.pendingFileSize = 1;
      keysToDelete.add(existing.pendingFileStorageKey);
    }
  }

  // Optimistic concurrency guard prevents approving/deleting files modified concurrently by Seller or another Admin
  const concurrencyFilter: Record<string, unknown> = {
    _id: objectId,
    status: existing.status,
    fileStorageKey: existing.fileStorageKey ?? { $exists: false },
    pendingFileStorageKey: existing.pendingFileStorageKey ?? { $exists: false },
  };

  const updated = await ProductModel.findOneAndUpdate(
    concurrencyFilter,
    {
      $set: updateFields,
      ...(Object.keys(unsetFields).length > 0 ? { $unset: unsetFields } : {}),
    },
    { returnDocument: "after", runValidators: true }
  )
    .select(
      "-fileStorageKey -pendingFileStorageKey -pendingFileType -pendingFileSize"
    )
    .populate("categoryId", "name slug")
    .populate("sellerId", "name email sellerApplication.storeName")
    .lean();

  if (!updated) {
    throw new AppError(
      409,
      "This product was modified concurrently. Please refresh and try again."
    );
  }

  for (const key of keysToDelete) {
    await deletePrivateFile(key);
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
    { returnDocument: "after", runValidators: true }
  ).lean();

  if (!updated) {
    throw new AppError(404, "Category not found");
  }

  return updated;
}
