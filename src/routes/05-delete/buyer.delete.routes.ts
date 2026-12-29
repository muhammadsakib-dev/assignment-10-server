import { Router } from "express";
import { verifyBuyer, verifyToken } from "../../middleware/auth.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import { deleteOwnReview } from "../../services/index.js";
import type { AuthenticatedRequest } from "../../types/index.js";
import { idParamSchema } from "../01-schemas/index.js";

const router = Router();

router.delete(
  "/reviews/:id",
  verifyToken,
  verifyBuyer,
  validateRequest({ params: idParamSchema }),
  async (req: AuthenticatedRequest, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const result = await deleteOwnReview(req.user!.id, id);
    res.json({
      success: true,
      data: result,
      message: "Review deleted successfully",
    });
  }
);

export const buyerDeleteRouter = router;
