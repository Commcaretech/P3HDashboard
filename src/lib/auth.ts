import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import type { Prisma } from "@prisma/client";
import { cookies } from "next/headers";
import { db } from "./db";
import { can } from "./domain";
export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
export function verifyPassword(password: string, hash: string) {
  const [salt, key] = hash.split(":");
  if (!salt || !key) return false;
  const derived = scryptSync(password, salt, 64);
  const stored = Buffer.from(key, "hex");
  return derived.length === stored.length && timingSafeEqual(derived, stored);
}
export const tokenHash = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export const normalizeIdentifier = (identifier: string) =>
  identifier.trim().toLowerCase();
// Staff sign in with the email address on their account, or their username.
// An identifier containing "@" is tried as an email first, then as a
// username; anything else is tried as a username first, then as an email.
export async function findUserByIdentifier(
  identifier: string,
  client: Prisma.TransactionClient = db,
) {
  const id = normalizeIdentifier(identifier);
  if (!id) return null;
  if (id.includes("@"))
    return (
      (await client.user.findUnique({ where: { email: id } })) ??
      (await client.user.findUnique({ where: { username: id } }))
    );
  return (
    (await client.user.findUnique({ where: { username: id } })) ??
    (await client.user.findUnique({ where: { email: id } }))
  );
}
export async function attemptLogin(identifier: string, password: string) {
  const id = normalizeIdentifier(identifier);
  const attempt = await db.loginAttempt.findUnique({ where: { username: id } });
  if (attempt?.lockedUntil && attempt.lockedUntil > new Date())
    throw new Error("Too many attempts. Try again in 15 minutes.");
  const user = await findUserByIdentifier(id);
  if (!user?.active || !verifyPassword(password, user.passwordHash)) {
    const failures =
      (attempt?.lockedUntil && attempt.lockedUntil < new Date()
        ? 0
        : (attempt?.failures ?? 0)) + 1;
    await db.loginAttempt.upsert({
      where: { username: id },
      create: {
        username: id,
        failures,
        lockedUntil: failures >= 5 ? new Date(Date.now() + 900000) : null,
      },
      update: {
        failures,
        lockedUntil: failures >= 5 ? new Date(Date.now() + 900000) : null,
      },
    });
    throw new Error("Username or password is incorrect.");
  }
  await db.loginAttempt.deleteMany({ where: { username: id } });
  return user;
}
export async function changeUserPassword(
  userId: string,
  opts: {
    currentPassword: string;
    newPassword: string;
    confirmPassword?: string;
    currentSessionId?: string;
  },
) {
  if (opts.confirmPassword !== undefined &&
    opts.confirmPassword !== opts.newPassword)
    throw new Error("New passwords do not match.");
  if (!opts.newPassword)
    throw new Error("Enter a new password.");
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!user.active || !verifyPassword(opts.currentPassword, user.passwordHash))
    throw new Error("Your current password is incorrect.");
  await db.user.update({
    where: { id: userId },
    data: {
      passwordHash: hashPassword(opts.newPassword),
      passwordChangeRequired: false,
    },
  });
  if (opts.currentSessionId)
    await db.session.deleteMany({
      where: { userId, id: { not: opts.currentSessionId } },
    });
  return true;
}
export async function currentUser() {
  const token = (await cookies()).get("p3h-session")?.value;
  if (!token) return null;
  const s = await db.session.findUnique({
    where: { id: tokenHash(token) },
    include: { user: { include: { allowedCentres: true } } },
  });
  return s && s.expiresAt > new Date() && s.user.active ? s.user : null;
}
export async function requireUser(
  action: "read" | "write" | "audit" | "admin" = "read",
) {
  const u = await currentUser();
  if (!u) throw new Error("Please sign in.");
  if (!can(u.role, action))
    throw new Error("Your role does not permit this action.");
  return u;
}
export async function startSession(userId: string) {
  const token = randomBytes(32).toString("hex");
  await db.session.create({
    data: {
      id: tokenHash(token),
      userId,
      expiresAt: new Date(Date.now() + 8 * 3600000),
    },
  });
  (await cookies()).set("p3h-session", token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: 8 * 3600,
  });
}
