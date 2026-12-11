import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { privateHeaders } from "@/lib/permission-key";
import { checkOrigin, errorResponse } from "@/lib/http";
import { backupBeforeImport } from "@/lib/desktop-data";
import {
  importSurveys,
  listSurveys,
  manageSurveyAlias,
  previewSurveys,
  surveyCandidates,
  surveyDetail,
  surveyHistory,
  surveyOverview,
  surveyOptions,
  updateSurvey,
} from "@/lib/surveys";
import {
  confirmSurveyMappings,
  mappingStats,
  previewSurveyMappings,
} from "@/lib/survey-mapping";

export async function GET(req: NextRequest) {
  try {
    const u = await requireUser(),
      f = Object.fromEntries(req.nextUrl.searchParams);
    const result =
      f.view === "options"
        ? await surveyOptions(u)
        : f.view === "mapping-stats"
          ? await mappingStats(u, f.centre || "")
          : f.view === "overview"
          ? await surveyOverview(u, f)
          : f.view === "history"
            ? await surveyHistory(u, f)
            : f.view === "detail"
              ? await surveyDetail(u, f.id || "")
              : f.view === "candidates"
                ? await surveyCandidates(u, f.id || "", f.q || "")
                : await listSurveys(u, f);
    return NextResponse.json(result, { headers: privateHeaders(u) });
  } catch (e) {
    return errorResponse(e);
  }
}
export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const u = await requireUser("write"),
      text = await req.text();
    if (Buffer.byteLength(text) > 10 * 1024 * 1024)
      throw new Error("Upload is too large (10 MB maximum).");
    const v = JSON.parse(text);
    // Mapping confirm saves in its own 25-row transactions, so it must
    // not run inside the single transaction below.
    if (v.action === "mapping-preview") {
      const result = await previewSurveyMappings(u, v);
      return NextResponse.json(result, { headers: privateHeaders(u) });
    }
    if (v.action === "mapping-confirm") {
      await backupBeforeImport("survey-mappings");
      const result = await confirmSurveyMappings(u, v);
      return NextResponse.json(result, { headers: privateHeaders(u) });
    }
    if (v.action === "import") await backupBeforeImport("survey-import");
    const result =
      v.action === "preview"
        ? await previewSurveys(u, v)
        : await db.$transaction(
            async (tx): Promise<unknown> =>
              v.action === "import"
                ? importSurveys(tx, u, v)
                : v.action === "alias"
                  ? manageSurveyAlias(tx, u, v)
                  : updateSurvey(tx, u, v),
            { timeout: 60000 },
          );
    return NextResponse.json(result, { headers: privateHeaders(u) });
  } catch (e) {
    return errorResponse(e);
  }
}
