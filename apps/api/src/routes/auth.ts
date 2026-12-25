import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { getEnv } from "../config/env";
import { signAuthToken } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { validate } from "../middleware/validate";
import { User } from "../models/User";

const signupBodySchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80, "Name is too long"),
  email: z
    .string()
    .trim()
    .email("Valid email is required")
    .transform((email) => email.toLowerCase()),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

const loginBodySchema = z.object({
  email: z
    .string()
    .trim()
    .email("Valid email is required")
    .transform((email) => email.toLowerCase()),
  password: z.string().min(1, "Password is required").max(128),
});

export const authRouter = Router();

authRouter.post("/signup", validate({ body: signupBodySchema }), async (req, res, next) => {
  try {
    const { name, email, password } = req.body as z.infer<typeof signupBodySchema>;
    const existing = await User.findOne({ email }).select("_id").lean();
    if (existing) {
      throw new AppError(409, "An account with this email already exists", "EMAIL_TAKEN");
    }

    const passwordHash = await bcrypt.hash(password, getEnv().BCRYPT_ROUNDS);
    const created = await User.create({
      name,
      email,
      passwordHash,
      role: "fan",
    });

    const user = {
      id: created._id.toString(),
      name: created.name,
      email: created.email,
      role: created.role,
    };
    const token = signAuthToken(user);

    res.status(201).json({ token, user });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/login", validate({ body: loginBodySchema }), async (req, res, next) => {
  try {
    const { email, password } = req.body as z.infer<typeof loginBodySchema>;
    const existing = await User.findOne({ email });
    if (!existing) {
      throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
    }

    const valid = await bcrypt.compare(password, existing.passwordHash);
    if (!valid) {
      throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
    }

    const user = {
      id: existing._id.toString(),
      name: existing.name,
      email: existing.email,
      role: existing.role,
    };
    const token = signAuthToken(user);

    res.status(200).json({ token, user });
  } catch (err) {
    next(err);
  }
});
