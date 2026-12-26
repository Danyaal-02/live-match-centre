import { Router } from "express";
import {
  createNotificationController,
  type NotificationControllerDeps,
} from "../controllers/notification.controller";
import { optionalAuth } from "../middleware/auth";
import { validate } from "../middleware/validate";
import {
  subscribePushBodySchema,
  unsubscribePushBodySchema,
} from "../schemas/notification.schema";

export type NotificationRouterDeps = NotificationControllerDeps;

export function createNotificationRouter(deps: NotificationRouterDeps = {}) {
  const router = Router();
  const controller = createNotificationController(deps);

  router.get("/vapid-public-key", controller.getVapidPublicKey);
  router.post(
    "/subscribe",
    optionalAuth,
    validate({ body: subscribePushBodySchema }),
    controller.subscribe,
  );
  router.delete(
    "/unsubscribe",
    validate({ body: unsubscribePushBodySchema }),
    controller.unsubscribe,
  );

  return router;
}
