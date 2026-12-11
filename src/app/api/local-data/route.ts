import { NextRequest, NextResponse } from "next/server";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { desktopDatabase } from "@/lib/desktop-data";
import { checkOrigin, errorResponse } from "@/lib/http";
import {
  backupFiles,
  createBackup,
  exists,
  inspectDatabase,
  selectedBackup,
  storagePaths,
  verifiedCopy,
} from "../../../../desktop/storage.cjs";

export const dynamic = "force-dynamic";

async function status(file: string) {
  const { backups, pending } = storagePaths(file);
  const files = await backupFiles(file);
  const latest = files.find((name) =>
    /^p3h-\d{4}-\d\d-\d\dT.*-[a-f0-9]{8}\.db$/.test(name),
  );
  return {
    database: "Ready",
    version: process.env.P3H_DESKTOP_VERSION,
    backupFolder: backups,
    lastBackup: latest
      ? (await stat(join(backups, latest))).mtime.toISOString()
      : null,
    files,
    restorePending: await exists(pending),
  };
}

export async function GET() {
  try {
    const file = desktopDatabase();
    if (!file) return new NextResponse(null, { status: 404 });
    await requireUser("admin");
    return NextResponse.json(await status(file));
  } catch (error) {
    return errorResponse(error);
  }
}

let changing = false;
export async function POST(request: NextRequest) {
  try {
    const file = desktopDatabase();
    if (!file) return new NextResponse(null, { status: 404 });
    checkOrigin(request);
    await requireUser("admin");
    const { action, filename, confirmation } = z
      .object({
        action: z.enum(["create", "verify", "restore", "cancel"]),
        filename: z.string().max(154).default(""),
        confirmation: z.string().default(""),
      })
      .parse(await request.json());
    if (changing) throw new Error("A local data operation is already running.");
    changing = true;
    try {
      const { pending } = storagePaths(file);
      if (action === "create") {
        await createBackup(file, "manual");
      } else if (action === "cancel") {
        await rm(pending, { force: true });
      } else {
        const source = await selectedBackup(file, filename);
        if (action === "verify") inspectDatabase(source);
        if (action === "restore") {
          if (confirmation !== "RESTORE")
            throw new Error("Type RESTORE to confirm.");
          if (await exists(pending))
            throw new Error(
              "Cancel the scheduled restore before selecting a different backup.",
            );
          const current = inspectDatabase(file);
          if (
            [...inspectDatabase(source)].some(
              (migration) => !current.has(migration),
            )
          ) {
            return NextResponse.json(
              {
                error: "This backup requires a newer version of P3H Dashboard.",
              },
              { status: 400 },
            );
          }
          await verifiedCopy(source, pending);
        }
      }
      return NextResponse.json(await status(file));
    } catch {
      return NextResponse.json(
        {
          error:
            "The backup operation could not finish. Check that the selected backup is valid and there is enough free space.",
        },
        { status: 400 },
      );
    } finally {
      changing = false;
    }
  } catch (error) {
    return errorResponse(error);
  }
}
