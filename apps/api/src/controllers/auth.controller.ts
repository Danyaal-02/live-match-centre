import type { Request, Response } from "express";
import type { z } from "zod";
import type { loginBodySchema, signupBodySchema } from "../schemas/auth.schema";
import { authService, type AuthService } from "../services/auth.service";

export function createAuthController(service: Pick<AuthService, "signup" | "login"> = authService) {
  return {
    async signup(req: Request, res: Response): Promise<void> {
      const body = req.body as z.infer<typeof signupBodySchema>;
      const result = await service.signup(body);
      res.status(201).json(result);
    },
    async login(req: Request, res: Response): Promise<void> {
      const body = req.body as z.infer<typeof loginBodySchema>;
      const result = await service.login(body);
      res.status(200).json(result);
    },
  };
}
