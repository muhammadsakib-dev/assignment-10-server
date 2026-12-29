import { AppError } from "../../middleware/error.middleware.js";
import { CategoryModel, OrderModel, ProductModel } from "../../models/index.js";
import type { ProductStatus, UpdateProductInput } from "../../types/index.js";
import { slugifyCategoryName, toObjectId } from "../helper.js";
import { deletePrivateFile } from "../storage.service.js";

const ACTIVE_PENDING_ORDER_WINDOW_MS = 30 * 60_000;

export async function assertSellerCanEditProduct(
  sellerId: string,
  productId: string
): Promise<void> {
  const product = await ProductModel.findOne({
    _id: toObjectId(productId, "productId"),
    sellerId: toObjectId(sellerId, "sellerId"),
  })
    .select("status")
    .lean();

  if (!product) {
    throw new AppError(404, "Product not found or you do not own this product");
  }

  if (product.status === "archived") {
    throw new AppError(
      403,
      "Archived products cannot be edited. Contact an administrator if reactivation is needed."
    );
  }
}

export async function updateSellerProduct(
  sellerId: string,
  productId: string,
  input: UpdateProductInput
) {
  const product = await ProductModel.findOne({
    _id: toObjectId(productId, "productId"),
    sellerId: toObjectId(sellerId, "sellerId"),
  }).select(
    "+fileStorageKey +pendingFileStorageKey +pendingFileType +pendingFileSize"
  );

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

  if (!previousFileKey && !input.fileStorageKey) {
    throw new AppError(
      400,
      "The previously rejected file was deleted from storage. Please upload a new digital product file to resubmit."
    );
  }

  const recentCutoff = new Date(Date.now() - ACTIVE_PENDING_ORDER_WINDOW_MS);
  const hasPaidOrInFlightOrders = Boolean(
    previousFileKey &&
      (await OrderModel.exists({
        "items.productId": product._id,
        $or: [
          { paymentStatus: "paid" },
          { paymentStatus: "pending", createdAt: { $gte: recentCutoff } },
        ],
      }))
  );

  // Stage replacements separately whenever the product is live or buyers depend on previousFileKey
  const mustStageReplacement =
    wasApproved || (Boolean(previousFileKey) && hasPaidOrInFlightOrders);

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

  // Any storefront-visible, pricing, category, tag, metadata, or file change requires Admin re-approval
  const hasMaterialChange =
    input.name !== undefined ||
    input.shortDescription !== undefined ||
    input.fullDescription !== undefined ||
    input.thumbnail !== undefined ||
    input.previewImages !== undefined ||
    input.regularPrice !== undefined ||
    input.discountPrice !== undefined ||
    input.fileStorageKey !== undefined ||
    input.fileType !== undefined ||
    input.fileSize !== undefined ||
    input.tags !== undefined ||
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
    if (mustStageReplacement) {
      product.pendingFileStorageKey = input.fileStorageKey;
      if (input.fileType !== undefined) {
        product.pendingFileType = input.fileType.toUpperCase();
      }
      if (input.fileSize !== undefined) {
        product.pendingFileSize = input.fileSize;
      }
    } else {
      product.fileStorageKey = input.fileStorageKey;
      product.pendingFileStorageKey = undefined;
      product.pendingFileType = undefined;
      product.pendingFileSize = undefined;
      if (input.fileType !== undefined) {
        product.fileType = input.fileType.toUpperCase();
      }
      if (input.fileSize !== undefined) {
        product.fileSize = input.fileSize;
      }
    }
  } else {
    if (input.fileType !== undefined)
      product.fileType = input.fileType.toUpperCase();
    if (input.fileSize !== undefined) product.fileSize = input.fileSize;
  }

  if (input.tags !== undefined) product.tags = input.tags;

  product.regularPrice = nextRegularPrice;
  product.discountPrice = nextDiscountPrice;

  if (hasMaterialChange) {
    product.status = "pending";
    product.rejectionReason = undefined;
  }

  await product.save();

  // Clean up superseded Google Drive files without breaking paid buyers' approved deliverable
  if (input.fileStorageKey) {
    if (mustStageReplacement) {
      if (previousPendingKey && previousPendingKey !== input.fileStorageKey) {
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
    pendingFileType: _hiddenPendingType,
    pendingFileSize: _hiddenPendingSize,
    ...publicFields
  } = safeObj;
  return {
    ...publicFields,
    hasDeliverableFile: Boolean(product.fileStorageKey),
  };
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
    { new: true, runValidators: true }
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
    { new: true, runValidators: true }
  ).lean();

  if (!updated) {
    throw new AppError(404, "Category not found");
  }

  return updated;
}
