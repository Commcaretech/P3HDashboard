import { z } from "zod";
import { Prisma } from "@prisma/client";
import { hashPassword } from "./auth";
import { getDefaultPasswordHash } from "./settings";
import { roles } from "./domain";
import { audit } from "./records";
type Tx = Prisma.TransactionClient;
export const staffAccountSchema = z.object({
  username: z.string().trim().min(3).max(80),
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().max(128).default(""),
  role: z.enum(roles),
  allCentres: z
    .enum(["All centres", "Selected centres"])
    .default("Selected centres"),
  centres: z.string().max(2000).default(""),
});
// Friendly duplicate errors instead of the raw unique-constraint failure.
// excludeUserId lets an account keep its own email/username when edited.
export async function assertStaffIdentifiersAvailable(
  tx: Tx,
  email: string,
  username?: string,
  excludeUserId?: string,
) {
  if (email) {
    const byEmail = await tx.user.findUnique({ where: { email } });
    if (byEmail && byEmail.id !== excludeUserId)
      throw new Error("That email is already used by another account.");
  }
  if (username) {
    const byUsername = await tx.user.findUnique({ where: { username } });
    if (byUsername && byUsername.id !== excludeUserId)
      throw new Error("That username is already used by another account.");
  }
}
// Resolve the initial password for a new staff account. An explicit
// password is used as-is; a blank one falls back to the Admin-set default
// password, and the account must then change it on first login.
export async function resolveInitialPassword(explicitPassword: string): Promise<{
  passwordHash: string;
  passwordChangeRequired: boolean;
}> {
  if (explicitPassword) {
    if (explicitPassword.length < 12)
      throw new Error(
        "Use at least 12 characters for the initial password.",
      );
    return {
      passwordHash: hashPassword(explicitPassword),
      passwordChangeRequired: false,
    };
  }
  const def = await getDefaultPasswordHash();
  if (!def)
    throw new Error(
      "Set a default password in Settings first, or enter an initial password.",
    );
  return { passwordHash: def, passwordChangeRequired: true };
}
export async function createStaffAccount(
  tx: Tx,
  adminId: string,
  data: unknown,
) {
  const v = staffAccountSchema.parse(data);
  const centres = [
    ...new Set(
      v.centres
        .split(/[,;\n]/)
        .map((c) => c.trim())
        .filter(Boolean),
    ),
  ];
  if (
    v.role !== "Admin" &&
    v.allCentres === "Selected centres" &&
    !centres.length
  )
    throw new Error("Choose at least one centre.");
  await assertStaffIdentifiersAvailable(tx, v.email, v.username.toLowerCase());
  const { passwordHash, passwordChangeRequired } =
    await resolveInitialPassword(v.password);
  let user;
  try {
    user = await tx.user.create({
      data: {
        username: v.username.toLowerCase(),
        name: v.name,
        email: v.email,
        passwordHash,
        passwordChangeRequired,
        role: v.role,
        allCentres: v.role === "Admin" || v.allCentres === "All centres",
        allowedCentres: {
          create: centres.map((centre) => ({ centre })),
        },
      },
    });
  } catch (e) {
    // Race with the checks above: map the unique-constraint failure to the
    // same friendly message instead of a raw database error.
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002"
    ) {
      const target = Array.isArray(
        (e.meta as { target?: unknown } | null)?.target,
      )
        ? ((e.meta as { target: unknown[] }).target.join(" ") as string)
        : "";
      if (target.includes("email"))
        throw new Error("That email is already used by another account.");
      if (target.includes("username"))
        throw new Error("That username is already used by another account.");
      throw new Error(
        "That email or username is already used by another account.",
      );
    }
    throw e;
  }
  await audit(tx, adminId, "Staff account created", "User", user.id, null, {
    name: v.name,
    role: v.role,
  });
  return { id: user.id };
}
