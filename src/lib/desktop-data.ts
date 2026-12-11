import { sqliteUrl } from "../../desktop/environment.cjs";

export function desktopDatabase() {
  if (process.env.P3H_DESKTOP !== "1") return null;
  const file = process.env.P3H_DESKTOP_DATABASE;
  if (!file || process.env.DATABASE_URL !== sqliteUrl(file))
    throw new Error("Desktop mode requires its local SQLite database.");
  return file;
}

export async function backupBeforeImport(
  reason: "member-import" | "survey-import" | "survey-mappings",
) {
  const file = desktopDatabase();
  if (!file) return;
  const { createBackup } = await import("../../desktop/storage.cjs");
  await createBackup(file, reason).catch(() => {
    throw new Error(
      "The import could not start because the local backup did not pass verification.",
    );
  });
}
