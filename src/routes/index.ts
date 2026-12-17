import { Router } from "express";
import { deleteRouter } from "./delete/index.js";
import { adminGetRouter } from "./get/admin.get.routes.js";
import { buyerGetRouter } from "./get/buyer.get.routes.js";
import { publicGetRouter } from "./get/public.get.routes.js";
import { sellerGetRouter } from "./get/seller.get.routes.js";
import { patchRouter } from "./patch/index.js";
import { postRouter } from "./post/index.js";

export const apiRouter = Router();

apiRouter.use(publicGetRouter);
apiRouter.use(buyerGetRouter);
apiRouter.use(sellerGetRouter);
apiRouter.use(adminGetRouter);
apiRouter.use(postRouter);
apiRouter.use(patchRouter);
apiRouter.use(deleteRouter);
