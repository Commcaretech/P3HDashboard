import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import {
  createRecoveryCode,
  resetPasswordWithCode,
} from "@/lib/password-recovery";
import { checkOrigin, errorResponse } from "@/lib/http";

const input = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("generate"),
    currentPassword: z.string().min(1).max(128),
  }),
  z.object({
    action: z.literal("reset"),
    identifier: z.string().trim().min(1).max(200),
    code: z.string().trim().max(80),
    newPassword: z.string().max(128),
    confirmPassword: z.string().max(128),
  }),
]);

export async function POST(req: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  if (process.env.P3H_DESKTOP !== "1")
    return NextResponse.json(
      { error: "Password recovery is available in P3H Desktop." },
      { status: 404, headers },
    );
  try {
    checkOrigin(req);
    const value = input.parse(await req.json());
    if (value.action === "generate") {
      const user = await requireUser();
      const code = await createRecoveryCode(user.id, value.currentPassword);
      return NextResponse.json({ code }, { headers });
    }
    await resetPasswordWithCode(
      value.identifier,
      value.code,
      value.newPassword,
      value.confirmPassword,
    );
    return NextResponse.json({ ok: true }, { headers });
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
