import { pino } from "pino";
import { env } from "./env.js";

export const logger = pino({
  level: env.NODE_ENV === "production" ? "info" : "debug",
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "*.authorization",
      "*.cookie",
      "*.*.authorization",
      "*.*.cookie",
      "password",
      "*.password",
      "*.*.password",
      "store_passwd",
      "*.store_passwd",
      "token",
      "*.token",
      "*.*.token",
      "secret",
      "*.secret",
      "*.*.secret",
      "apiKey",
      "*.apiKey",
      "*.*.apiKey",
    ],
    censor: "[REDACTED]",
  },
  base: {
    service: "pixelmart-api",
    env: env.NODE_ENV,
  },
});
