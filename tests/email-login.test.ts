import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
const path = resolve("data", `email-login-${randomUUID()}.db`),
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
const { hashPassword, findUserByIdentifier, attemptLogin } = await import(
  "../src/lib/auth"
);
const { createStaffAccount, assertStaffIdentifiersAvailable } = await import(
  "../src/lib/staff"
);
const { setDefaultPassword, isDefaultPasswordSet } = await import(
  "../src/lib/settings"
);
after(() => db.$disconnect());
const staffPassword = "staff-password-123";
const admin = await db.user.create({
  data: {
    username: "yule",
    name: "Fictional Admin",
    passwordHash: hashPassword("admin-password-123"),
    role: "Admin",
  },
});
const staff = await db.user.create({
  data: {
    username: "mei",
    name: "Fictional Mei",
    passwordHash: hashPassword(staffPassword),
    email: "mei.chen@example.test",
    role: "Staff",
  },
});
await db.user.create({
  data: {
    username: "dormant",
    name: "Fictional Dormant",
    passwordHash: hashPassword("dormant-password-123"),
    email: "dormant@example.test",
    role: "Staff",
    active: false,
  },
});
await db.user.create({
  data: {
    username: "weird@name",
    name: "Fictional Weird",
    passwordHash: hashPassword("weird-password-123"),
    role: "Staff",
  },
});
const createViaTx = (data: unknown) =>
  db.$transaction((tx) => createStaffAccount(tx, admin.id, data));
const baseStaff = (overrides: Record<string, unknown> = {}) => ({
  username: `new.staff.${randomUUID().slice(0, 8)}`,
  name: "Fictional New Staff",
  email: `new.staff.${randomUUID().slice(0, 8)}@example.test`,
  password: "explicit-password-123",
  role: "Staff",
  allCentres: "All centres",
  centres: "",
  ...overrides,
});

test("login lookup finds a user by email, case-insensitively", async () => {
  const found = await findUserByIdentifier("  MEI.CHEN@EXAMPLE.TEST ");
  assert.equal(found?.id, staff.id);
});

test("login lookup finds a user by username", async () => {
  assert.equal((await findUserByIdentifier("mei"))?.id, staff.id);
  assert.equal((await findUserByIdentifier("MEI"))?.id, staff.id);
});

test("login lookup falls back from email to username", async () => {
  assert.equal((await findUserByIdentifier("weird@name"))?.id, (
    await db.user.findUniqueOrThrow({ where: { username: "weird@name" } })
  ).id);
});

test("login lookup returns null for unknown identifiers", async () => {
  assert.equal(await findUserByIdentifier("nobody@example.test"), null);
  assert.equal(await findUserByIdentifier("nobody"), null);
});

test("login by email succeeds; the email-less admin still signs in by username", async () => {
  assert.equal(
    (await attemptLogin("mei.chen@example.test", staffPassword)).id,
    staff.id,
  );
  assert.equal(
    (await attemptLogin("yule", "admin-password-123")).id,
    admin.id,
  );
});

test("login with an unknown identifier fails with the generic message", async () => {
  await assert.rejects(
    attemptLogin("ghost@example.test", "whatever-password-123"),
    /Username or password is incorrect\./,
  );
  await assert.rejects(
    attemptLogin("ghost", "whatever-password-123"),
    /Username or password is incorrect\./,
  );
});

test("login with the right identifier and wrong password fails generically", async () => {
  await assert.rejects(
    attemptLogin("mei.chen@example.test", "wrong-password-123"),
    /Username or password is incorrect\./,
  );
  await assert.rejects(
    attemptLogin("mei", "wrong-password-123"),
    /Username or password is incorrect\./,
  );
});

test("login rejects an inactive user with the generic message", async () => {
  await assert.rejects(
    attemptLogin("dormant@example.test", "dormant-password-123"),
    /Username or password is incorrect\./,
  );
});

test("five failed logins lock the identifier for 15 minutes, others unaffected", async () => {
  const id = `lockout.${randomUUID().slice(0, 8)}`;
  for (let i = 0; i < 5; i++)
    await assert.rejects(
      attemptLogin(id, "wrong-password-123"),
      /Username or password is incorrect\./,
    );
  await assert.rejects(
    attemptLogin(id, "wrong-password-123"),
    /Too many attempts\. Try again in 15 minutes\./,
  );
  assert.equal(
    (await attemptLogin("mei.chen@example.test", staffPassword)).id,
    staff.id,
  );
});

test("auth route returns the generic message for failed logins", async () => {
  const { POST } = await import("../src/app/api/auth/route");
  const { NextRequest } = await import("next/server");
  const post = (body: unknown) =>
    POST(
      new NextRequest("https://p3h.example.test/api/auth", {
        method: "POST",
        headers: {
          origin: "https://p3h.example.test",
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      }),
    );
  for (const body of [
    { action: "login", identifier: "ghost@example.test", password: "x" },
    {
      action: "login",
      identifier: "mei.chen@example.test",
      password: "wrong-password-123",
    },
  ]) {
    const res = await post(body);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), {
      error: "Username or password is incorrect.",
    });
  }
});

test("creating a staff account without an email is rejected", async () => {
  const data = baseStaff();
  delete (data as Record<string, unknown>).email;
  await assert.rejects(createViaTx(data), /email/);
});

test("creating a staff account with an invalid email is rejected", async () => {
  await assert.rejects(
    createViaTx(baseStaff({ email: "not-an-email" })),
    /email/,
  );
});

test("creating a staff account with a duplicate email is rejected", async () => {
  await assert.rejects(
    createViaTx(baseStaff({ email: "MEI.CHEN@example.test" })),
    /That email is already used by another account\./,
  );
});

test("creating a staff account with a duplicate username is rejected", async () => {
  await assert.rejects(
    createViaTx(baseStaff({ username: "MEI" })),
    /That username is already used by another account\./,
  );
});

test("explicit password creates an account that signs in by email, flag off", async () => {
  const data = baseStaff();
  const { id } = await createViaTx(data);
  const created = await db.user.findUniqueOrThrow({ where: { id } });
  assert.equal(created.email, data.email);
  assert.equal(created.passwordChangeRequired, false);
  assert.equal(
    (await attemptLogin(data.email as string, "explicit-password-123")).id,
    id,
  );
});

test("blank password with no default set is rejected with the clear error", async () => {
  await db.appSetting.deleteMany();
  assert.equal(await isDefaultPasswordSet(), false);
  await assert.rejects(
    createViaTx(baseStaff({ password: "" })),
    /Set a default password in Settings first, or enter an initial password\./,
  );
});

test("blank password with a default set creates a flag-on account that signs in with the default", async () => {
  await setDefaultPassword("shared-default-123");
  assert.equal(await isDefaultPasswordSet(), true);
  const data = baseStaff({ password: "" });
  const { id } = await createViaTx(data);
  const created = await db.user.findUniqueOrThrow({ where: { id } });
  assert.equal(created.passwordChangeRequired, true);
  assert.equal(
    (await attemptLogin(data.email as string, "shared-default-123")).id,
    id,
  );
});

test("staff-settings email clash is rejected, keeping your own email is fine", async () => {
  // The email belongs to staff; excluding a different user still clashes.
  await assert.rejects(
    db.$transaction((tx) =>
      assertStaffIdentifiersAvailable(tx, "mei.chen@example.test", undefined, admin.id),
    ),
    /That email is already used by another account\./,
  );
  // Same user keeping their own email, and an unused email, both pass.
  await db.$transaction((tx) =>
    assertStaffIdentifiersAvailable(tx, "mei.chen@example.test", undefined, staff.id),
  );
  await db.$transaction((tx) =>
    assertStaffIdentifiersAvailable(tx, "unused@example.test", undefined, staff.id),
  );
});
