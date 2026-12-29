import { Router } from "express";
import { verifySeller, verifyToken } from "../../middleware/auth.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import { deleteOrArchiveSellerProduct } from "../../services/index.js";
import type { AuthenticatedRequest } from "../../types/index.js";
import { idParamSchema } from "../01-schemas/index.js";

const router = Router();

router.delete(
  "/seller/products/:id",
  verifyToken,
  verifySeller,
  validateRequest({ params: idParamSchema }),
  async (req: AuthenticatedRequest, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const result = await deleteOrArchiveSellerProduct(req.user!.id, id);
    res.json({
      success: true,
      data: result,
      message:
        result.action === "archived"
          ? "Product archived to preserve existing buyer downloads"
          : "Product deleted successfully",
    });
  }
);

export const sellerDeleteRouter = router;
