import { Router } from "express";
import { verifyBuyer, verifyToken } from "../../middleware/auth.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import { updateOwnProfile, updateOwnReview } from "../../services/index.js";
import type {
  AuthenticatedRequest,
  UpdateProfileInput,
  UpdateReviewInput,
} from "../../types/index.js";
import {
  idParamSchema,
  updateProfileBodySchema,
  updateReviewBodySchema,
} from "../01-schemas/index.js";

const router = Router();

router.patch(
  "/users/me",
  verifyToken,
  validateRequest({ body: updateProfileBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as UpdateProfileInput;
    const updated = await updateOwnProfile(req.user!.id, body);
    res.json({
      success: true,
      data: updated,
      message: "Profile updated successfully",
    });
  }
);

router.patch(
  "/reviews/:id",
  verifyToken,
  verifyBuyer,
  validateRequest({ params: idParamSchema, body: updateReviewBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const body = req.body as UpdateReviewInput;
    const updated = await updateOwnReview(req.user!.id, id, body);
    res.json({
      success: true,
      data: updated,
      message: "Review updated successfully",
    });
  }
);

export const userPatchRouter = router;
