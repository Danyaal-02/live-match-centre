import { z } from "zod";

export const signupBodySchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80, "Name is too long"),
  email: z
    .string()
    .trim()
    .email("Valid email is required")
    .transform((email) => email.toLowerCase()),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export const loginBodySchema = z.object({
  email: z
    .string()
    .trim()
    .email("Valid email is required")
    .transform((email) => email.toLowerCase()),
  password: z.string().min(1, "Password is required").max(128),
});
