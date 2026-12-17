import { randomBytes } from "node:crypto";
import { db } from "./db";
import {
  findUserByIdentifier,
  hashPassword,
  normalizeIdentifier,
  tokenHash,
  verifyPassword,
} from "./auth";
import { audit } from "./records";

const recoveryKey = (id: string) => `passwordRecovery:${id}`;
// Binding the digest to the password hash invalidates the code if the
// password is changed by its owner or an administrator.
const recoveryDigest = (code: string, passwordHash: string) =>
  tokenHash(`${code}:${passwordHash}`);

export async function createRecoveryCode(
  userId: string,
  currentPassword: string,
) {
  return db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (
      !user?.active ||
      user.passwordChangeRequired ||
      !verifyPassword(currentPassword, user.passwordHash)
    )
      throw new Error(
        "Enter your current personal password to create a recovery code.",
      );

    const code = randomBytes(24).toString("base64url");
    const key = recoveryKey(user.id);
    const value = recoveryDigest(code, user.passwordHash);
    await tx.appSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
    await audit(
      tx,
      user.id,
      "Password recovery code created",
      "User",
      user.id,
      null,
      {},
    );
    return code;
  });
}

export async function resetPasswordWithCode(
  identifier: string,
  code: string,
  newPassword: string,
  confirmPassword: string,
) {
  if (newPassword !== confirmPassword)
    throw new Error("New passwords do not match.");
  if (newPassword.length < 12)
    throw new Error("Use at least 12 characters for your new password.");
  const invalid =
    "Account or recovery code is incorrect, or the code has already been used.";
  if (!/^[A-Za-z0-9_-]{32}$/.test(code)) throw new Error(invalid);

  await db.$transaction(async (tx) => {
    const user = await findUserByIdentifier(identifier, tx);
    if (!user?.active) throw new Error(invalid);
    const consumed = await tx.appSetting.deleteMany({
      where: {
        key: recoveryKey(user.id),
        value: recoveryDigest(code, user.passwordHash),
      },
    });
    if (consumed.count !== 1) throw new Error(invalid);

    const updated = await tx.user.updateMany({
      where: { id: user.id, active: true, passwordHash: user.passwordHash },
      data: {
        passwordHash: hashPassword(newPassword),
        passwordChangeRequired: false,
      },
    });
    if (updated.count !== 1) throw new Error(invalid);
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.loginAttempt.deleteMany({
      where: {
        username: {
          in: [
            normalizeIdentifier(identifier),
            user.username,
            ...(user.email ? [user.email] : []),
          ],
        },
      },
    });
    await audit(
      tx,
      user.id,
      "Password recovered with recovery code",
      "User",
      user.id,
      null,
      {},
    );
  });
}
