import { Router } from "express";
import { isGeminiConfigured } from "../../config/01-core/env.js";
import { AppError } from "../../middleware/error.middleware.js";
import { createRateLimiter } from "../../middleware/rateLimit.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  type AiChatHistoryItem,
  generateAiProductRecommendations,
  handleSslcommerzCancelCallback,
  handleSslcommerzFailCallback,
  handleSslcommerzIpnCallback,
  handleSslcommerzSuccessCallback,
  handleStripeWebhookEvent,
  streamAiProductRecommendations,
} from "../../services/index.js";
import { aiRecommendationBodySchema } from "../01-schemas/index.js";

const router = Router();

const aiRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 15,
  message: "Too many AI recommendation requests. Please wait a minute.",
});

const gatewayCallbackRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 40,
  message: "Too many payment callback requests. Please try again shortly.",
});

router.post(
  "/ai/recommendations",
  aiRateLimiter,
  validateRequest({ body: aiRecommendationBodySchema }),
  async (req, res) => {
    const { query } = req.body as { query: string };
    const result = await generateAiProductRecommendations(query);
    res.json({ success: true, data: result });
  }
);

router.post(
  "/ai/recommendations/stream",
  aiRateLimiter,
  validateRequest({ body: aiRecommendationBodySchema }),
  async (req, res) => {
    if (!isGeminiConfigured) {
      throw new AppError(503, "AI assistant is currently not configured.");
    }

    const { query, history } = req.body as {
      query: string;
      history?: AiChatHistoryItem[];
    };

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const abortController = new AbortController();
    // Listen to res.close (not req.close, which fires right after express.json consumes the POST body)
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const sendSseEvent = (eventName: string, payload: unknown) => {
      if (res.writableEnded || abortController.signal.aborted) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      await streamAiProductRecommendations({
        query,
        history,
        signal: abortController.signal,
        callbacks: {
          onDelta: (text) => sendSseEvent("delta", { text }),
          onRecommendations: (recommendations) =>
            sendSseEvent("recommendations", { recommendations }),
          onDone: (meta) => sendSseEvent("done", meta),
        },
      });
    } catch (err: unknown) {
      if (!abortController.signal.aborted && !res.writableEnded) {
        const message =
          err instanceof AppError
            ? err.message
            : "AI assistant is temporarily unavailable. Please try again shortly.";
        sendSseEvent("error", { message });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  }
);

router.post("/payments/stripe/webhook", async (req, res) => {
  if (!Buffer.isBuffer(req.body)) {
    throw new AppError(400, "Raw webhook payload is required");
  }
  const result = await handleStripeWebhookEvent(
    req.body,
    req.header("stripe-signature")
  );
  res.json({ success: true, data: result });
});

router.post(
  "/payments/sslcommerz/success",
  gatewayCallbackRateLimiter,
  async (req, res) => {
    const payload =
      typeof req.body === "object" && req.body !== null
        ? (req.body as Record<string, unknown>)
        : {};
    const { redirectUrl } = await handleSslcommerzSuccessCallback(payload);
    res.redirect(303, redirectUrl);
  }
);

router.post(
  "/payments/sslcommerz/fail",
  gatewayCallbackRateLimiter,
  async (req, res) => {
    const payload =
      typeof req.body === "object" && req.body !== null
        ? (req.body as Record<string, unknown>)
        : {};
    const cbToken =
      typeof req.query.cb_token === "string" ? req.query.cb_token : "";
    const { redirectUrl } = await handleSslcommerzFailCallback(
      payload,
      cbToken
    );
    res.redirect(303, redirectUrl);
  }
);

router.post(
  "/payments/sslcommerz/cancel",
  gatewayCallbackRateLimiter,
  async (req, res) => {
    const payload =
      typeof req.body === "object" && req.body !== null
        ? (req.body as Record<string, unknown>)
        : {};
    const cbToken =
      typeof req.query.cb_token === "string" ? req.query.cb_token : "";
    const { redirectUrl } = await handleSslcommerzCancelCallback(
      payload,
      cbToken
    );
    res.redirect(303, redirectUrl);
  }
);

router.post(
  "/payments/sslcommerz/ipn",
  gatewayCallbackRateLimiter,
  async (req, res) => {
    const payload =
      typeof req.body === "object" && req.body !== null
        ? (req.body as Record<string, unknown>)
        : {};
    const result = await handleSslcommerzIpnCallback(payload);
    res.json({ success: true, data: result });
  }
);

export const publicPostRouter = router;
