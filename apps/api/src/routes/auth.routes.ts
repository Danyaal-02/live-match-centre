import { Router } from "express";
import { createAuthController } from "../controllers/auth.controller";
import { validate } from "../middleware/validate";
import { loginBodySchema, signupBodySchema } from "../schemas/auth.schema";
import { asyncHandler } from "../utils/asyncHandler";

export function createAuthRouter() {
  const router = Router();
  const controller = createAuthController();

  router.post("/signup", validate({ body: signupBodySchema }), asyncHandler(controller.signup));
  router.post("/login", validate({ body: loginBodySchema }), asyncHandler(controller.login));

  return router;
}

export const authRouter = createAuthRouter();
