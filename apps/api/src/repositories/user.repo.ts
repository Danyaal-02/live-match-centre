import { User, type UserDocument, type UserRole } from "../models/User";

export interface UserRepository {
  findByEmail(email: string): Promise<UserDocument | null>;
  existsByEmail(email: string): Promise<boolean>;
  create(input: {
    name: string;
    email: string;
    passwordHash: string;
    role: UserRole;
  }): Promise<UserDocument>;
  upsertAdmin(input: {
    name: string;
    email: string;
    passwordHash: string;
  }): Promise<void>;
  ensureIndexes(): Promise<void>;
}

export class MongooseUserRepository implements UserRepository {
  async findByEmail(email: string): Promise<UserDocument | null> {
    return User.findOne({ email });
  }

  async existsByEmail(email: string): Promise<boolean> {
    const existing = await User.findOne({ email }).select("_id").lean();
    return existing !== null;
  }

  async create(input: {
    name: string;
    email: string;
    passwordHash: string;
    role: UserRole;
  }): Promise<UserDocument> {
    return User.create(input);
  }

  async upsertAdmin(input: {
    name: string;
    email: string;
    passwordHash: string;
  }): Promise<void> {
    await User.findOneAndUpdate(
      { email: input.email },
      {
        $set: {
          name: input.name,
          passwordHash: input.passwordHash,
          role: "admin",
        },
        $setOnInsert: {
          email: input.email,
          createdAt: new Date(),
        },
      },
      { upsert: true, new: true },
    );
  }

  async ensureIndexes(): Promise<void> {
    await User.createIndexes();
  }
}

export const userRepository = new MongooseUserRepository();
