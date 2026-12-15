import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { checkOrigin, errorResponse } from "@/lib/http";
import { permissionKey, privateHeaders } from "@/lib/permission-key";

const scopeSchema = z.enum([
  "my-work",
  "members",
  "care-recipients",
  "surveys",
  "alerts",
  "member-import-draft",
  "survey-import-draft",
]);
const viewsSchema = z
  .array(
    z.object({
      name: z.string().trim().min(1).max(60),
      filters: z.record(z.string().max(40), z.string().max(250)),
    }),
  )
  .max(12);
const isDraft = (scope: string) => scope.endsWith("-draft");

export async function GET(req: NextRequest) {
  try {
    const scope = scopeSchema.parse(req.nextUrl.searchParams.get("scope"));
    const user = await requireUser(isDraft(scope) ? "write" : undefined);
    const setting = await db.appSetting.findUnique({
      where: { key: `workspacePreference:${user.id}:${scope}` },
    });
    const saved = setting && JSON.parse(setting.value);
    const value = saved?.access === permissionKey(user) ? saved.value : null;
    return NextResponse.json({ value }, { headers: privateHeaders(user) });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const text = await req.text();
    if (Buffer.byteLength(text) > 20 * 1024 * 1024)
      throw new Error(
        "This draft is too large to save. Split the import into smaller files.",
      );
    const { scope, value } = z
      .object({
        scope: scopeSchema,
        value: z.unknown(),
      })
      .parse(JSON.parse(text));
    const user = await requireUser(isDraft(scope) ? "write" : undefined);
    const key = `workspacePreference:${user.id}:${scope}`;
    if (value === null) {
      await db.appSetting.deleteMany({ where: { key } });
    } else {
      const validated = isDraft(scope)
        ? z.record(z.string(), z.unknown()).parse(value)
        : viewsSchema.parse(value);
      const stored = JSON.stringify({
        access: permissionKey(user),
        value: validated,
      });
      await db.appSetting.upsert({
        where: { key },
        create: { key, value: stored },
        update: { value: stored },
      });
    }
    return NextResponse.json({ ok: true }, { headers: privateHeaders(user) });
  } catch (e) {
    return errorResponse(e);
  }
}
