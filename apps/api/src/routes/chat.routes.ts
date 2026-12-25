import { Router } from "express";
import { createChatController } from "../controllers/chat.controller";
import { requireAuth } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { chatBodySchema } from "../schemas/chat.schema";
import { matchIdParamsSchema } from "../schemas/match.schema";
import type { ChatServiceDeps } from "../services/chat.service";
import { asyncHandler } from "../utils/asyncHandler";

export type ChatRouterDeps = ChatServiceDeps;

export function createChatRouter(deps: ChatRouterDeps = {}) {
  const router = Router();
  const controller = createChatController(deps);

  router.post(
    "/:id/chat",
    requireAuth,
    validate({ params: matchIdParamsSchema, body: chatBodySchema }),
    asyncHandler(controller.postMessage),
  );

  return router;
}
