import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";
import { AppError } from "./error.middleware.js";

export interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

export function validateRequest(schemas: ValidationSchemas) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (schemas.params) {
      const parsedParams = schemas.params.safeParse(req.params);
      if (!parsedParams.success) {
        next(
          new AppError(
            400,
            "Invalid route parameters",
            parsedParams.error.issues.map((issue) => ({
              field: issue.path.join("."),
              message: issue.message,
            }))
          )
        );
        return;
      }
      res.locals.validatedParams = parsedParams.data;
    }

    if (schemas.query) {
      const parsedQuery = schemas.query.safeParse(req.query);
      if (!parsedQuery.success) {
        next(
          new AppError(
            400,
            "Invalid query parameters",
            parsedQuery.error.issues.map((issue) => ({
              field: issue.path.join("."),
              message: issue.message,
            }))
          )
        );
        return;
      }
      // Express 5 defines req.query as a read-only getter; store parsed query in res.locals
      res.locals.validatedQuery = parsedQuery.data;
    }

    if (schemas.body) {
      const parsedBody = schemas.body.safeParse(req.body);
      if (!parsedBody.success) {
        next(
          new AppError(
            400,
            "Invalid request body",
            parsedBody.error.issues.map((issue) => ({
              field: issue.path.join("."),
              message: issue.message,
            }))
          )
        );
        return;
      }
      req.body = parsedBody.data;
    }

    next();
  };
}
