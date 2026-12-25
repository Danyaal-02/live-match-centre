import { userRepository, type UserRepository } from "../repositories/user.repo";
import type { AuthUser } from "../types";
import { hashPassword, signAuthToken, verifyPassword } from "../utils/crypto";
import { AppError } from "../utils/errors";

export interface AuthResult {
  token: string;
  user: AuthUser;
}

export class AuthService {
  constructor(private readonly users: Pick<UserRepository, "existsByEmail" | "create" | "findByEmail"> = userRepository) {}

  async signup(input: { name: string; email: string; password: string }): Promise<AuthResult> {
    const exists = await this.users.existsByEmail(input.email);
    if (exists) {
      throw new AppError(409, "An account with this email already exists", "EMAIL_TAKEN");
    }

    const passwordHash = await hashPassword(input.password);
    const created = await this.users.create({
      name: input.name,
      email: input.email,
      passwordHash,
      role: "fan",
    });

    const user: AuthUser = {
      id: created._id.toString(),
      name: created.name,
      email: created.email,
      role: created.role,
    };
    return { token: signAuthToken(user), user };
  }

  async login(input: { email: string; password: string }): Promise<AuthResult> {
    const existing = await this.users.findByEmail(input.email);
    if (!existing) {
      throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
    }

    const valid = await verifyPassword(input.password, existing.passwordHash);
    if (!valid) {
      throw new AppError(401, "Invalid email or password", "INVALID_CREDENTIALS");
    }

    const user: AuthUser = {
      id: existing._id.toString(),
      name: existing.name,
      email: existing.email,
      role: existing.role,
    };
    return { token: signAuthToken(user), user };
  }
}

export const authService = new AuthService();
