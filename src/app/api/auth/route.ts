import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  currentUser,
  hashPassword,
  startSession,
  tokenHash,
  attemptLogin,
  changeUserPassword,
} from "@/lib/auth";
import { checkOrigin, errorResponse } from "@/lib/http";
import { permissionKey, privateHeaders } from "@/lib/permission-key";
import { checkSetupAccess } from "@/lib/setup-access";
export async function GET() {
  try {
    const user = await currentUser();
    return NextResponse.json(
      {
        user: user
          ? {
              id: user.id,
              name: user.name,
              role: user.role,
              accessKey: permissionKey(user),
              passwordChangeRequired: user.passwordChangeRequired,
            }
          : null,
        setup: user ? false : (await db.user.count()) === 0,
        setupRequiresToken: Boolean(process.env.SETUP_TOKEN),
        hosted: process.env.DATABASE_URL?.startsWith("postgres") ?? false,
        desktop: process.env.P3H_DESKTOP === "1",
      },
      {
        headers: user
          ? privateHeaders(user)
          : { "Cache-Control": "private, no-store" },
      },
    );
  } catch {
    return NextResponse.json(
      {
        error:
          "Cannot connect to the database. Check the deployment and migration instructions.",
      },
      { status: 503 },
    );
  }
}
export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const v = z
      .object({
        action: z.enum(["login", "setup", "logout", "changePassword"]),
        username: z.string().trim().max(80).default(""),
        identifier: z.string().trim().max(200).default(""),
        password: z.string().max(128).default(""),
        currentPassword: z.string().max(128).default(""),
        newPassword: z.string().max(128).default(""),
        confirmPassword: z.string().max(128).default(""),
        name: z.string().trim().max(100).default(""),
        setupToken: z.string().max(256).default(""),
      })
      .parse(await req.json());
    if (v.action === "logout") {
      const c = await cookies();
      const t = c.get("p3h-session")?.value;
      if (t) await db.session.deleteMany({ where: { id: tokenHash(t) } });
      c.delete("p3h-session");
      return NextResponse.json({ ok: true });
    }
    let user;
    if (v.action === "setup") {
      checkSetupAccess(
        req.headers.get("origin")!,
        v.setupToken,
        process.env.SETUP_TOKEN,
      );
      if (!v.username || !v.name)
        throw new Error("Name and username are required.");
      if (v.password.length < 12)
        throw new Error("The administrator password must contain at least 12 characters.");
      user = await db.$transaction(
        async (tx) => {
          if (await tx.user.count())
            throw new Error("Setup is already complete.");
          return tx.user.create({
            data: {
              username: v.username.toLowerCase(),
              name: v.name,
              passwordHash: hashPassword(v.password),
              role: "Admin",
            },
          });
        },
        { isolationLevel: "Serializable" },
      );
    } else if (v.action === "changePassword") {
      const me = await currentUser();
      if (!me) throw new Error("Please sign in.");
      const token = (await cookies()).get("p3h-session")?.value;
      await changeUserPassword(me.id, {
        currentPassword: v.currentPassword,
        newPassword: v.newPassword,
        confirmPassword: v.confirmPassword,
        currentSessionId: token ? tokenHash(token) : undefined,
      });
      return NextResponse.json({ ok: true, passwordChangeRequired: false });
    } else {
      user = await attemptLogin(v.identifier, v.password);
    }
    await startSession(user.id);
    return NextResponse.json({
      ok: true,
      passwordChangeRequired: user.passwordChangeRequired,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
