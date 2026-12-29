import { Router } from "express";
import {
  adminGetRouter,
  buyerGetRouter,
  publicGetRouter,
  sellerGetRouter,
} from "./02-get/index.js";
import {
  adminPostRouter,
  buyerPostRouter,
  publicPostRouter,
  sellerPostRouter,
} from "./03-post/index.js";
import {
  adminPatchRouter,
  sellerPatchRouter,
  userPatchRouter,
} from "./04-patch/index.js";
import {
  adminDeleteRouter,
  buyerDeleteRouter,
  sellerDeleteRouter,
} from "./05-delete/index.js";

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
