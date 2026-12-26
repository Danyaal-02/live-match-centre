import type { RequestHandler } from "express";
import {
  subscribePushBodySchema,
  unsubscribePushBodySchema,
} from "../schemas/notification.schema";
import { notificationService, type NotificationService } from "../services/notification.service";
import { asyncHandler } from "../utils/asyncHandler";

export interface NotificationControllerDeps {
  notificationService?: NotificationService;
}

export function createNotificationController(deps: NotificationControllerDeps = {}) {
  const service = deps.notificationService ?? notificationService;

  const getVapidPublicKey: RequestHandler = (_req, res) => {
    res.status(200).json(service.getVapidConfig());
  };

  const subscribe: RequestHandler = asyncHandler(async (req, res) => {
    const body = subscribePushBodySchema.parse(req.body);
    const result = await service.subscribe({
      matchId: body.matchId,
      endpoint: body.subscription.endpoint,
      keys: body.subscription.keys,
      userId: req.authUser?.id ?? null,
    });
    res.status(201).json(result);
  });

  const unsubscribe: RequestHandler = asyncHandler(async (req, res) => {
    const body = unsubscribePushBodySchema.parse(req.body);
    const result = await service.unsubscribe(body.endpoint);
    res.status(200).json(result);
  });

  return { getVapidPublicKey, subscribe, unsubscribe };
}
