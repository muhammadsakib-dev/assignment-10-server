import { Router } from "express";
import {
  adminDeleteRouter,
  buyerDeleteRouter,
  sellerDeleteRouter,
} from "./delete/index.js";
import {
  adminGetRouter,
  buyerGetRouter,
  publicGetRouter,
  sellerGetRouter,
} from "./get/index.js";
import {
  adminPatchRouter,
  sellerPatchRouter,
  userPatchRouter,
} from "./patch/index.js";
import {
  adminPostRouter,
  buyerPostRouter,
  publicPostRouter,
  sellerPostRouter,
} from "./post/index.js";

export const apiRouter = Router();

apiRouter.use(publicGetRouter);
apiRouter.use(buyerGetRouter);
apiRouter.use(sellerGetRouter);
apiRouter.use(adminGetRouter);

apiRouter.use(publicPostRouter);
apiRouter.use(buyerPostRouter);
apiRouter.use(sellerPostRouter);
apiRouter.use(adminPostRouter);

apiRouter.use(userPatchRouter);
apiRouter.use(sellerPatchRouter);
apiRouter.use(adminPatchRouter);

apiRouter.use(buyerDeleteRouter);
apiRouter.use(sellerDeleteRouter);
apiRouter.use(adminDeleteRouter);
