import { connectDatabase, disconnectDatabase } from "../config/01-core/db.js";
import { isGoogleDriveConfigured } from "../config/01-core/env.js";
import { logger } from "../config/01-core/logger.js";
import {
  buildGoogleDriveStorageKey,
  parseGoogleDriveStorageKey,
  uploadGoogleDriveFile,
} from "../config/02-integrations/googleDrive.js";
import {
  OrderModel,
  PaymentModel,
  ProductModel,
  ReviewModel,
} from "../models/index.js";
import {
  calculateItemPricing,
  recalculateProductRating,
  roundCurrency,
} from "../services/01-shared/helper.js";
import { resolveSeedPassword } from "./authHelper.js";
import { DEMO_PRODUCTS } from "./demoProducts.js";
import {
  DEMO_BUYERS,
  DEMO_SELLERS,
  ensureDemoCategories,
  ensureDemoUsers,
} from "./demoUsers.js";

function buildDemoOrderNumber(
  paidAt: Date,
  productIndex: number,
  saleIndex: number
): string {
  const datePart = paidAt.toISOString().slice(0, 10).replace(/-/g, "");
  const prodHex = (productIndex + 1).toString(16).toUpperCase().padStart(2, "0");
  const saleHex = (saleIndex + 1).toString(16).toUpperCase().padStart(2, "0");
  // Strictly matches /^PM-\d{8}-[A-F0-9]{6}$/
  return `PM-${datePart}-DE${prodHex}${saleHex}`;
}

async function runDemoSeed(): Promise<void> {
  if (!isGoogleDriveConfigured) {
    throw new Error(
      "Google Drive credentials are required in server/.env so all 15 empty demo files are stored in Google Drive."
    );
  }

  await connectDatabase();

  const { password: demoPassword, generated } =
    resolveSeedPassword("DEMO_SEED_PASSWORD");
  const categoryIdBySlug = await ensureDemoCategories();
  const { sellersByKey, buyers } = await ensureDemoUsers(demoPassword);

  let uploadedDriveFiles = 0;
  let createdOrders = 0;
  let createdReviews = 0;

  const sellerSummaryMap = new Map<
    string,
    {
      storeName: string;
      email: string;
      products: number;
      sales: number;
      gross: number;
      net: number;
      reviews: number;
    }
  >();

  for (const seller of DEMO_SELLERS) {
    sellerSummaryMap.set(seller.key, {
      storeName: seller.storeName,
      email: seller.email,
      products: 0,
      sales: 0,
      gross: 0,
      net: 0,
      reviews: 0,
    });
  }

  for (const [prodIdx, item] of DEMO_PRODUCTS.entries()) {
    const sellerDoc = sellersByKey.get(item.sellerKey);
    const categoryId = categoryIdBySlug.get(item.categorySlug);
    const summary = sellerSummaryMap.get(item.sellerKey);
    if (!sellerDoc || !categoryId || !summary) {
      throw new Error(`Missing seller or category for product ${item.slug}`);
    }

    const existingProduct = await ProductModel.findOne({ slug: item.slug })
      .select("+fileStorageKey")
      .exec();

    let fileStorageKey = existingProduct?.fileStorageKey;
    if (!fileStorageKey || !parseGoogleDriveStorageKey(fileStorageKey)) {
      const emptyDemoBuffer = Buffer.alloc(0);
      const driveFileName = `${item.slug}${item.fileExt}`;
      const driveFileId = await uploadGoogleDriveFile(
        driveFileName,
        emptyDemoBuffer,
        item.mimeType
      );
      fileStorageKey = buildGoogleDriveStorageKey(driveFileId, item.fileExt);
      uploadedDriveFiles += 1;
    }

    const productDoc =
      existingProduct ??
      (await ProductModel.create({
        name: item.name,
        slug: item.slug,
        categoryId,
        sellerId: sellerDoc._id,
        shortDescription: item.shortDescription,
        fullDescription: item.fullDescription,
        thumbnail: item.thumbnail,
        previewImages: item.previewImages,
        fileStorageKey,
        fileType: item.fileType,
        fileSize: "0 B",
        regularPrice: item.regularPrice,
        discountPrice: item.discountPrice,
        tags: item.tags,
        status: "approved",
        totalSales: 0,
        averageRating: 0,
        reviewCount: 0,
      }));

    if (existingProduct && existingProduct.fileStorageKey !== fileStorageKey) {
      existingProduct.fileStorageKey = fileStorageKey;
      existingProduct.fileSize = "0 B";
      await existingProduct.save();
    }

    const pricing = calculateItemPricing(item.regularPrice, item.discountPrice);
    summary.products += 1;

    for (let saleIdx = 0; saleIdx < item.salesCount; saleIdx += 1) {
      const buyerDoc = buyers[saleIdx];
      const reviewSeed = item.reviews[saleIdx];
      if (!buyerDoc || !reviewSeed) continue;

      const daysAgo = item.daysAgoList[saleIdx] ?? (saleIdx + 1) * 10;
      const paidAt = new Date(Date.now() - daysAgo * 86_400_000);

      let orderDoc = await OrderModel.findOne({
        buyerId: buyerDoc._id,
        paymentStatus: "paid",
        "items.productId": productDoc._id,
      });

      if (!orderDoc) {
        const orderNumber = buildDemoOrderNumber(paidAt, prodIdx, saleIdx);
        const transactionId = `pi_demo_${orderNumber.toLowerCase().replace(/[^a-z0-9]/g, "_")}`;

        orderDoc = await OrderModel.create({
          orderNumber,
          buyerId: buyerDoc._id,
          buyerEmail: buyerDoc.email,
          items: [
            {
              productId: productDoc._id,
              sellerId: sellerDoc._id,
              productName: productDoc.name,
              thumbnail: productDoc.thumbnail,
              regularPrice: productDoc.regularPrice,
              effectivePrice: pricing.effectivePrice,
              quantity: 1,
              grossSale: pricing.grossSale,
              commission: pricing.commission,
              netEarnings: pricing.netEarnings,
              lastDownloadedAt: new Date(paidAt.getTime() + 15 * 60_000),
            },
          ],
          subtotal: productDoc.regularPrice,
          discountAmount: pricing.discountAmount,
          totalAmount: pricing.effectivePrice,
          paymentStatus: "paid",
          orderStatus: "completed",
          paymentGateway: "stripe",
          gatewayAmount: pricing.effectivePrice,
          gatewayCurrency: "USD",
          transactionId,
          paidAt,
          createdAt: paidAt,
          updatedAt: paidAt,
        });
        createdOrders += 1;
      }

      const txId =
        orderDoc.transactionId ??
        `pi_demo_${orderDoc.orderNumber.toLowerCase().replace(/[^a-z0-9]/g, "_")}`;

      const existingPayment = await PaymentModel.findOne({
        transactionId: txId,
      });
      if (!existingPayment) {
        await PaymentModel.create({
          transactionId: txId,
          orderId: orderDoc._id,
          buyerId: buyerDoc._id,
          gateway: "stripe",
          amount: pricing.effectivePrice,
          currency: "USD",
          status: "paid",
          validatedAt: orderDoc.paidAt ?? paidAt,
          gatewaySummary: {
            paymentIntentId: txId,
            paymentMethodType: "card",
            gatewayStatus: "paid",
          },
          createdAt: orderDoc.paidAt ?? paidAt,
          updatedAt: orderDoc.paidAt ?? paidAt,
        });
      }

      const existingReview = await ReviewModel.findOne({
        productId: productDoc._id,
        buyerId: buyerDoc._id,
      });

      if (!existingReview) {
        const reviewedAt = new Date(
          (orderDoc.paidAt ?? paidAt).getTime() + 86_400_000
        );
        await ReviewModel.create({
          productId: productDoc._id,
          buyerId: buyerDoc._id,
          sellerId: sellerDoc._id,
          orderId: orderDoc._id,
          rating: reviewSeed.rating,
          comment: reviewSeed.comment,
          isRemoved: false,
          createdAt: reviewedAt,
          updatedAt: reviewedAt,
        });
        createdReviews += 1;
      }

      summary.sales += 1;
      summary.gross = roundCurrency(summary.gross + pricing.grossSale);
      summary.net = roundCurrency(summary.net + pricing.netEarnings);
      summary.reviews += 1;
    }

    const paidUnits = await OrderModel.aggregate<{ _id: null; units: number }>([
      {
        $match: {
          paymentStatus: "paid",
          "items.productId": productDoc._id,
        },
      },
      { $unwind: "$items" },
      { $match: { "items.productId": productDoc._id } },
      { $group: { _id: null, units: { $sum: "$items.quantity" } } },
    ]);

    await ProductModel.findByIdAndUpdate(productDoc._id, {
      $set: { totalSales: paidUnits[0]?.units ?? item.salesCount },
    });
    await recalculateProductRating(productDoc._id);
  }

  logger.info(
    {
      sellers: DEMO_SELLERS.length,
      buyers: DEMO_BUYERS.length,
      products: DEMO_PRODUCTS.length,
      uploadedDriveFiles,
      createdOrders,
      createdReviews,
    },
    "PixelMart demo marketplace seed completed"
  );

  process.stdout.write("\n=== PixelMart Demo Seed Summary ===\n");
  for (const row of sellerSummaryMap.values()) {
    process.stdout.write(
      `Seller: ${row.storeName} (${row.email}) | Products: ${row.products} | Sales: ${row.sales} | Gross: $${row.gross.toFixed(2)} | Net (90%): $${row.net.toFixed(2)} | Reviews: ${row.reviews}\n`
    );
  }
  process.stdout.write(
    `Google Drive empty files uploaded this run: ${uploadedDriveFiles} (all 15 products backed by Google Drive)\n`
  );
  if (generated) {
    process.stdout.write(
      `Demo account password (for newly created accounts): ${demoPassword}\n`
    );
  }
  process.stdout.write("===================================\n");

  await disconnectDatabase();
}

runDemoSeed().catch((err: unknown) => {
  logger.error({ err }, "Demo marketplace seed failed");
  process.exit(1);
});
