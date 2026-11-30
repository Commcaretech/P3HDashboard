import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { buildMappingTemplate } from "@/lib/survey-mapping";
import { errorResponse } from "@/lib/http";

export async function GET() {
  try {
    await requireUser();
    const buffer = await buildMappingTemplate();
    return new NextResponse(buffer as unknown as BodyInit, {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition":
          'attachment; filename="survey-name-mapping-template.xlsx"',
        "Content-Length": String(buffer.length),
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
