import { z } from "zod";

export const aiChatHistoryItemSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(600),
});

export const aiRecommendationBodySchema = z.object({
  query: z.string().trim().min(2).max(300),
  history: z.array(aiChatHistoryItemSchema).max(6).optional(),
});
