const { DatabaseSync, backup } = require("node:sqlite");
const { access, mkdir, readdir, rename, rm } = require("node:fs/promises");
const { join, dirname } = require("node:path");
const { randomUUID } = require("node:crypto");

function withDatabase(file, readOnly, action) {
  const database = new DatabaseSync(file, { readOnly, timeout: 5000 });
  try {
    return action(database);
  } finally {
    database.close();
  }
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return false;
  }
}

function inspectDatabase(file) {
  return withDatabase(file, true, (database) => {
    const integrity = database.prepare("PRAGMA integrity_check").all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") {
      throw new Error("The SQLite integrity check failed.");
    }
    const tables = new Set(
      database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((table) => table.name),
    );
    if (
      !["Person", "User", "_prisma_migrations"].every((table) =>
        tables.has(table),
      )
    ) {
      throw new Error("Select a P3H Dashboard SQLite backup.");
    }
    const migrations = database
      .prepare(
        "SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations",
      )
      .all();
    if (!migrations.some((migration) => migration.finished_at))
      throw new Error("The database has no completed P3H migrations.");
    if (
      migrations.some(
        (migration) => !migration.finished_at && !migration.rolled_back_at,
      )
    ) {
      throw new Error(
        "The database has an incomplete migration. Contact your administrator.",
      );
    }
    return new Set(
      migrations
        .filter(
          (migration) => migration.finished_at && !migration.rolled_back_at,
        )
        .map((migration) => migration.migration_name),
    );
  });
}

function storagePaths(databasePath) {
  const root = dirname(dirname(databasePath));
  return {
    backups: join(root, "backups"),
    pending: join(root, "data", "restore-pending.db"),
  };
}

async function verifiedCopy(source, destination) {
  await mkdir(dirname(destination), { recursive: true });
  const temporary = join(
    dirname(destination),
    ".backup-" + randomUUID() + ".tmp",
  );
  const database = new DatabaseSync(source, { readOnly: true, timeout: 5000 });
  try {
    await backup(database, temporary);
    inspectDatabase(temporary);
    await rename(temporary, destination);
  } finally {
    database.close();
    await rm(temporary, { force: true });
  }
}

async function createBackup(databasePath, reason) {
  const name =
    "p3h-" +
    new Date().toISOString().replace(/[:.]/g, "-") +
    "-" +
    reason +
    "-" +
    randomUUID().slice(0, 8) +
    ".db";
  await verifiedCopy(
    databasePath,
    join(storagePaths(databasePath).backups, name),
  );
  return name;
}

const backupName = /^[a-z0-9][a-z0-9._ -]{0,150}\.db$/i;

async function backupFiles(databasePath) {
  const { backups } = storagePaths(databasePath);
  await mkdir(backups, { recursive: true });
  return (await readdir(backups, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && backupName.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse();
}

async function selectedBackup(databasePath, name) {
  if (!(await backupFiles(databasePath)).includes(name))
    throw new Error("Select a backup from the local backup folder.");
  return join(storagePaths(databasePath).backups, name);
}

function prepareForReplacement(databasePath) {
  withDatabase(databasePath, false, (database) => {
    const checkpoint = database
      .prepare("PRAGMA wal_checkpoint(TRUNCATE)")
      .get();
    const mode = database.prepare("PRAGMA journal_mode = DELETE").get();
    if (checkpoint.busy || mode.journal_mode !== "delete")
      throw new Error("The SQLite database is still in use.");
  });
}

module.exports = {
  backupFiles,
  createBackup,
  exists,
  inspectDatabase,
  prepareForReplacement,
  selectedBackup,
  storagePaths,
  verifiedCopy,
};
