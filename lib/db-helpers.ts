import { User, RefreshToken } from "@/lib/models";
import type { StoredUser } from "@/app/api/auth/_lib";
import connectDB from "@/lib/db";

export async function findUserById(id: string): Promise<StoredUser | null> {
  await connectDB();
  const u = await User.findOne({ userId: id }).lean<{ userId: string; name: string; email: string; passwordHash: string }>();
  if (!u) return null;
  return { id: u.userId, name: u.name, email: u.email, passwordHash: u.passwordHash };
}

export async function findUserByEmail(email: string): Promise<StoredUser | null> {
  await connectDB();
  const u = await User.findOne({ email: email.toLowerCase() }).lean<{ userId: string; name: string; email: string; passwordHash: string }>();
  if (!u) return null;
  return { id: u.userId, name: u.name, email: u.email, passwordHash: u.passwordHash };
}

export async function createUser(user: Omit<StoredUser, "id"> & { id?: string }): Promise<StoredUser> {
  await connectDB();
  const userId = user.id ?? crypto.randomUUID();
  const u = await User.create({ userId, name: user.name, email: user.email, passwordHash: user.passwordHash });
  return { id: u.userId as string, name: u.name as string, email: u.email as string, passwordHash: u.passwordHash as string };
}

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

export async function saveRefreshToken(token: string, userId: string): Promise<void> {
  await connectDB();
  await RefreshToken.updateOne(
    { token },
    { token, userId, expiresAt: new Date(Date.now() + SEVEN_DAYS) },
    { upsert: true }
  );
}

export async function deleteRefreshToken(token: string): Promise<void> {
  await connectDB();
  await RefreshToken.deleteOne({ token });
}

export async function isRefreshTokenValid(token: string): Promise<boolean> {
  await connectDB();
  return !!(await RefreshToken.findOne({ token }));
}
