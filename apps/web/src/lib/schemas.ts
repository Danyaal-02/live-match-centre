import { z } from "zod";

export const loginFormSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address"),
  password: z.string().min(1, "Password is required").max(128),
});

export const signupFormSchema = z.object({
  name: z.string().trim().min(1, "Display name is required").max(80, "Name is too long"),
  email: z.string().trim().email("Please enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export const predictionFormSchema = z.object({
  over: z.coerce.number().int().min(1, "Over must be at least 1"),
  bucket: z.enum(["0-5", "6-10", "11+"]),
});

export const chatFormSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(500, "Message must be 500 characters or fewer"),
});

export const askFormSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Question cannot be empty")
    .max(500, "Question must be 500 characters or fewer"),
});

export type LoginFormValues = z.infer<typeof loginFormSchema>;
export type SignupFormValues = z.infer<typeof signupFormSchema>;
export type PredictionFormValues = z.infer<typeof predictionFormSchema>;
export type ChatFormValues = z.infer<typeof chatFormSchema>;
export type AskFormValues = z.infer<typeof askFormSchema>;
