import type { AuthSession } from "../../types";
import { requestJson } from "./client";

export async function signupUser(input: {
  name: string;
  email: string;
  password: string;
}): Promise<AuthSession> {
  return requestJson<AuthSession>("/api/auth/signup", { method: "POST", body: input });
}

export async function loginUser(input: {
  email: string;
  password: string;
}): Promise<AuthSession> {
  return requestJson<AuthSession>("/api/auth/login", { method: "POST", body: input });
}
