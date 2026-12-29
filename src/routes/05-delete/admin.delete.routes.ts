import { Router } from "express";
import { verifyAdmin, verifyToken } from "../../middleware/auth.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import { adminDeleteProduct, adminRemoveReview } from "../../services/index.js";
import { adminRemoveReviewBodySchema, idParamSchema } from "../01-schemas/index.js";

const router = Router();

router.delete(
  "/admin/products/:id",
  verifyToken,
  verifyAdmin,
  validateRequest({ params: idParamSchema }),
  async (_req, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const result = await adminDeleteProduct(id);
    res.json({
      success: true,
      data: result,
      message:
        result.action === "archived"
          ? "Product archived to preserve verified buyer downloads"
          : "Product deleted successfully",
    });
  }
);

router.delete(
  "/admin/reviews/:id",
  verifyToken,
  verifyAdmin,
  validateRequest({
    params: idParamSchema,
    body: adminRemoveReviewBodySchema,
  }),
  async (req, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const { moderationReason } = req.body as { moderationReason: string };
    const updated = await adminRemoveReview(id, moderationReason);
    res.json({
      success: true,
      data: updated,
      message: "Review removed by moderation",
    });
  }
);

export const adminDeleteRouter = router;
