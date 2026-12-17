import fs from "node:fs";
import { AppError } from "../../middleware/error.middleware.js";
import { OrderModel, ProductModel } from "../../models/index.js";
import { resolvePrivateFilePath, toObjectId } from "../helper.js";

async function safelyRemoveOrArchiveProduct(
  productId: string,
  sellerId?: string
): Promise<{ action: "deleted" | "archived"; productId: string }> {
  const productObjectId = toObjectId(productId, "productId");
  const query = sellerId
    ? { _id: productObjectId, sellerId: toObjectId(sellerId, "sellerId") }
    : { _id: productObjectId };

  const product = await ProductModel.findOne(query).select("+fileStorageKey");
  if (!product) {
    throw new AppError(
      404,
      sellerId
        ? "Product not found or you do not own this product"
        : "Product not found"
    );
  }

  const paidOrderCount = await OrderModel.countDocuments({
    paymentStatus: "paid",
    "items.productId": productObjectId,
  });

  // Preserve download access for existing verified buyers by archiving sold products
  if (paidOrderCount > 0) {
    product.status = "archived";
    await product.save();
    return { action: "archived", productId };
  }

  const fileKey = product.fileStorageKey;
  await ProductModel.deleteOne({ _id: productObjectId });

  if (fileKey) {
    try {
      const filePath = resolvePrivateFilePath(fileKey);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Non-fatal cleanup miss for missing local artifact
    }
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
