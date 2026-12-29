import { AppError } from "../../middleware/error.middleware.js";
import { OrderModel, ProductModel } from "../../models/index.js";
import { toObjectId } from "../01-shared/helper.js";
import { deletePrivateFile } from "../01-shared/storage.service.js";

async function safelyRemoveOrArchiveProduct(
  productId: string,
  sellerId?: string
): Promise<{ action: "deleted" | "archived"; productId: string }> {
  const productObjectId = toObjectId(productId, "productId");
  const query = sellerId
    ? { _id: productObjectId, sellerId: toObjectId(sellerId, "sellerId") }
    : { _id: productObjectId };

  const product = await ProductModel.findOne(query).select(
    "+fileStorageKey +pendingFileStorageKey"
  );
  if (!product) {
    throw new AppError(
      404,
      sellerId
        ? "Product not found or you do not own this product"
        : "Product not found"
    );
  }

  const recentPendingCutoff = new Date(Date.now() - 30 * 60_000);
  const hasActiveOrPaidOrders = Boolean(
    await OrderModel.exists({
      "items.productId": productObjectId,
      $or: [
        { paymentStatus: "paid" },
        { paymentStatus: "pending", createdAt: { $gte: recentPendingCutoff } },
      ],
    })
  );

  // Preserve download access for existing verified buyers or in-flight checkouts by archiving
  if (hasActiveOrPaidOrders) {
    const pendingKey = product.pendingFileStorageKey;
    product.status = "archived";
    product.pendingFileStorageKey = undefined;
    product.pendingFileType = undefined;
    product.pendingFileSize = undefined;
    await product.save();
    if (pendingKey) {
      await deletePrivateFile(pendingKey);
    }
    return { action: "archived", productId };
  }

  const fileKey = product.fileStorageKey;
  const pendingKey = product.pendingFileStorageKey;
  await ProductModel.deleteOne({ _id: productObjectId });

  if (fileKey) {
    await deletePrivateFile(fileKey);
  }
  if (pendingKey && pendingKey !== fileKey) {
    await deletePrivateFile(pendingKey);
  }

  return { action: "deleted", productId };
}

export async function deleteOrArchiveSellerProduct(
  sellerId: string,
  productId: string
) {
  return safelyRemoveOrArchiveProduct(productId, sellerId);
}

export async function adminDeleteProduct(productId: string) {
  return safelyRemoveOrArchiveProduct(productId);
}
