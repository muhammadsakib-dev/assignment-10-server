import { Router } from "express";
import { verifyAdmin, verifyToken } from "../../middleware/auth.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import { createAdminCategory } from "../../services/index.js";
import { adminCategoryBodySchema } from "../01-schemas/index.js";

const router = Router();

router.post(
  "/admin/categories",
  verifyToken,
  verifyAdmin,
  validateRequest({ body: adminCategoryBodySchema }),
  async (req, res) => {
    const body = req.body as { name: string; description?: string };
    const category = await createAdminCategory(body);
    res.status(201).json({
      success: true,
      data: category,
      message: "Category created successfully",
    });
  }
);

export const adminPostRouter = router;
