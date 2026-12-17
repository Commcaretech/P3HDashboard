import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
const path = resolve("data", `staff-password-${randomUUID()}.db`),
  url = `file:${path.replace(/\\/g, "/")}`;
process.env.DATABASE_URL = url;
process.env.APP_ORIGIN = "https://p3h.example.test";
new DatabaseSync(path).close();
execFileSync(
  process.execPath,
  ["node_modules/prisma/build/index.js", "migrate", "deploy"],
  { env: process.env, stdio: "pipe" },
);
const { db } = await import("../src/lib/db");
const {
  hashPassword,
  verifyPassword,
  attemptLogin,
  changeUserPassword,
  tokenHash,
} = await import("../src/lib/auth");
const {
  getDefaultPasswordHash,
  isDefaultPasswordSet,
  setDefaultPassword,
} = await import("../src/lib/settings");
after(() => db.$disconnect());
const { createRecoveryCode, resetPasswordWithCode } = await import("../src/lib/password-recovery");
const user = await db.user.create({
  data: {
    username: "changeme",
    name: "Fictional ChangeMe",
    passwordHash: hashPassword("original-password-123"),
    email: "changeme@example.test",
    role: "Staff",
    passwordChangeRequired: true,
  },
});

test("offline recovery replaces older codes and consumes a valid code once", async () => {
  const oldPassword = "original-recovery-test";
  const newPassword = "updated-recovery-test";
  const admin = await db.user.create({
    data: { username: "offline-recovery", name: "Fictional Recovery Admin",
      passwordHash: hashPassword(oldPassword), role: "Admin" },
  });
  await db.session.create({ data: {
    id: "synthetic-recovery-session", userId: admin.id,
    expiresAt: new Date(Date.now() + 60_000),
  } });
  await assert.rejects(createRecoveryCode(admin.id, "wrong"), /current personal password/);
  const replaced = await createRecoveryCode(admin.id, oldPassword);
  const code = await createRecoveryCode(admin.id, oldPassword);
  await assert.rejects(resetPasswordWithCode(admin.username, replaced, newPassword, newPassword), /incorrect/);
  await assert.rejects(resetPasswordWithCode(user.username, code, newPassword, newPassword), /incorrect/);
  await assert.rejects(resetPasswordWithCode(admin.username, code, newPassword, "mismatch"), /match/);
  await resetPasswordWithCode(admin.username, code, newPassword, newPassword);
  assert.equal(await db.session.count({ where: { userId: admin.id } }), 0);
  assert.equal((await attemptLogin(admin.username, newPassword)).id, admin.id);
  await assert.rejects(resetPasswordWithCode(admin.username, code, oldPassword, oldPassword), /incorrect/);
});

test("default password is unset at first", async () => {
  assert.equal(await isDefaultPasswordSet(), false);
  assert.equal(await getDefaultPasswordHash(), null);
});

test("an empty default password is rejected", async () => {
  await assert.rejects(setDefaultPassword(""), /Enter a default password\./);
  assert.equal(await isDefaultPasswordSet(), false);
});

test("a short default password is accepted", async () => {
  await setDefaultPassword("short");
  assert.equal(await isDefaultPasswordSet(), true);
});

test("the stored default password is a hash, never the plaintext", async () => {
  await setDefaultPassword("shared-default-123");
  assert.equal(await isDefaultPasswordSet(), true);
  const row = await db.appSetting.findUniqueOrThrow({
    where: { key: "defaultPasswordHash" },
  });
  assert.notEqual(row.value, "shared-default-123");
  assert.ok(verifyPassword("shared-default-123", row.value));
  assert.equal(await getDefaultPasswordHash(), row.value);
});

test("changing a password with the wrong current password is rejected", async () => {
  await assert.rejects(
    changeUserPassword(user.id, {
      currentPassword: "not-the-password-123",
      newPassword: "brand-new-password-123",
      confirmPassword: "brand-new-password-123",
    }),
    /Your current password is incorrect\./,
  );
});

test("an empty new password is rejected", async () => {
  await assert.rejects(
    changeUserPassword(user.id, {
      currentPassword: "original-password-123",
      newPassword: "",
      confirmPassword: "",
    }),
    /Enter a new password\./,
  );
});

test("a short new password is accepted", async () => {
  await changeUserPassword(user.id, {
    currentPassword: "original-password-123",
    newPassword: "short",
    confirmPassword: "short",
  });
  const updated = await db.user.findUniqueOrThrow({
    where: { id: user.id },
  });
  assert.ok(verifyPassword("short", updated.passwordHash));
  // Restore the original password: later tests sign in with it.
  await changeUserPassword(user.id, {
    currentPassword: "short",
    newPassword: "original-password-123",
    confirmPassword: "original-password-123",
  });
});

test("mismatched confirmation is rejected", async () => {
  await assert.rejects(
    changeUserPassword(user.id, {
      currentPassword: "original-password-123",
      newPassword: "brand-new-password-123",
      confirmPassword: "different-password-123",
    }),
    /New passwords do not match\./,
  );
});

test("a successful change swaps the password, clears the flag and drops other sessions", async () => {
  const currentSession = tokenHash("current-session-token");
  const otherSession = tokenHash("other-session-token");
  const expiresAt = new Date(Date.now() + 3600000);
  await db.session.createMany({
    data: [
      { id: currentSession, userId: user.id, expiresAt },
      { id: otherSession, userId: user.id, expiresAt },
    ],
  });
  await changeUserPassword(user.id, {
    currentPassword: "original-password-123",
    newPassword: "brand-new-password-123",
    confirmPassword: "brand-new-password-123",
    currentSessionId: currentSession,
  });
  await assert.rejects(
    attemptLogin("changeme@example.test", "original-password-123"),
    /Username or password is incorrect\./,
  );
  assert.equal(
    (await attemptLogin("changeme@example.test", "brand-new-password-123"))
      .id,
    user.id,
  );
  const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  assert.equal(after.passwordChangeRequired, false);
  assert.deepEqual(
    (await db.session.findMany({ where: { userId: user.id } })).map(
      (s) => s.id,
    ),
    [currentSession],
  );
});

test("a change without a current session id leaves sessions alone", async () => {
  const session = tokenHash("lone-session-token");
  await db.session.create({
    data: { id: session, userId: user.id, expiresAt: new Date(Date.now() + 3600000) },
  });
  await changeUserPassword(user.id, {
    currentPassword: "brand-new-password-123",
    newPassword: "another-new-password-123",
    confirmPassword: "another-new-password-123",
  });
  assert.ok(
    await db.session.findUnique({ where: { id: session } }),
  );
});

test("login returns the change-required flag for the account", async () => {
  const flagged = await db.user.create({
    data: {
      username: "flagged",
      name: "Fictional Flagged",
      passwordHash: hashPassword("flagged-password-123"),
      email: "flagged@example.test",
      role: "Staff",
      passwordChangeRequired: true,
    },
  });
  assert.equal(
    (await attemptLogin("flagged@example.test", "flagged-password-123"))
      .passwordChangeRequired,
    true,
  );
  assert.equal(
    (await attemptLogin("changeme@example.test", "another-new-password-123"))
      .passwordChangeRequired,
    false,
  );
  assert.equal(flagged.passwordChangeRequired, true);
});
