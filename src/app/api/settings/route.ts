import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { checkOrigin, errorResponse } from "@/lib/http";
import { db } from "@/lib/db";
import {
  isDefaultPasswordSet,
  setDefaultPassword,
} from "@/lib/settings";
export async function GET() {
  try {
    await requireUser("admin");
    return NextResponse.json(
      { defaultPasswordSet: await isDefaultPasswordSet() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const u = await requireUser("admin");
    const v = z
      .object({
        password: z
          .string()
          .min(12, "Use at least 12 characters for the default password.")
          .max(128),
      })
      .parse(await req.json());
    await setDefaultPassword(v.password);
    // Record that the default was changed, never its value.
    await db.auditLog.create({
      data: {
        userId: u.id,
        action: "Default staff password updated",
        entityType: "AppSetting",
        entityId: "defaultPasswordHash",
        changes: { set: true },
      },
    });
    return NextResponse.json({ ok: true, defaultPasswordSet: true });
  } catch (e) {
    return errorResponse(e);
  }
}
