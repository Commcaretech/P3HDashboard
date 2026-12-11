const { spawn } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { mkdir, readdir, rename, rm, writeFile } = require("node:fs/promises");
const { dirname, join } = require("node:path");
const { randomUUID } = require("node:crypto");
const { sqliteUrl, localEnvironment } = require("./environment.cjs");
const {
  createBackup,
  exists,
  inspectDatabase,
  prepareForReplacement,
  storagePaths,
  verifiedCopy,
} = require("./storage.cjs");

function migrate(databasePath, resources) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        join(
          resources,
          "migration",
          "node_modules",
          "prisma",
          "build",
          "index.js",
        ),
        "migrate",
        "deploy",
        "--schema",
        join(resources, "migration", "prisma", "schema.prisma"),
      ],
      {
        cwd: join(resources, "migration"),
        env: {
          ...localEnvironment(),
          DATABASE_URL: sqliteUrl(databasePath),
          ...(process.platform === "win32" && {
            PRISMA_SCHEMA_ENGINE_BINARY: join(
              resources,
              "migration",
              "node_modules",
              "@prisma",
              "engines",
              "schema-engine-windows.exe",
            ),
            PRISMA_QUERY_ENGINE_LIBRARY: join(
              resources,
              "migration",
              "node_modules",
              "@prisma",
              "engines",
              "query_engine-windows.dll.node",
            ),
          }),
        },
        stdio: "ignore",
        windowsHide: true,
        timeout: 90_000,
      },
    );
    const stop = () => child.kill();
    process.once("exit", stop);
    child.once("error", reject);
    child.once("exit", (code) => {
      process.removeListener("exit", stop);
      if (code === 0) resolve();
      else reject(new Error("P3H database migrations could not finish."));
    });
  });
}

async function initializeDatabase(databasePath, resources) {
  const { pending } = storagePaths(databasePath);
  const directories = await readdir(
    join(resources, "migration", "prisma", "migrations"),
    { withFileTypes: true },
  );
  const migrations = new Set(
    directories
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
  const initialized = await exists(databasePath);
  const marker = join(dirname(databasePath), "initialized");
  if (!initialized && (await exists(marker)))
    throw new Error("The existing local database is missing.");
  if (!initialized && (await exists(pending)))
    throw new Error(
      "A restore is pending but the current database is missing.",
    );
  const source = (await exists(pending))
    ? pending
    : initialized
      ? databasePath
      : null;
  const applied = source ? inspectDatabase(source) : new Set();
  if ([...applied].some((entry) => !migrations.has(entry)))
    throw new Error("This database requires a newer version of P3H.");
  if (source === databasePath && applied.size === migrations.size) {
    if (!(await exists(marker)))
      await writeFile(marker, "P3H SQLite workspace\n");
    return;
  }

  await mkdir(dirname(databasePath), { recursive: true });
  if (initialized)
    await createBackup(
      databasePath,
      source === pending ? "before-restore" : "before-migration",
    );
  const candidate = join(
    dirname(databasePath),
    ".migration-" + randomUUID() + ".db",
  );
  try {
    if (source) await verifiedCopy(source, candidate);
    else new DatabaseSync(candidate).close();
    await migrate(candidate, resources);
    const installed = inspectDatabase(candidate);
    if (installed.size !== migrations.size)
      throw new Error("The P3H database is missing required migrations.");
    prepareForReplacement(candidate);
    if (initialized) prepareForReplacement(databasePath);
    await rename(candidate, databasePath);
    if (!(await exists(marker)))
      await writeFile(marker, "P3H SQLite workspace\n");
    if (source === pending) await rm(pending);
  } finally {
    await rm(candidate, { force: true });
  }
}

module.exports = { initializeDatabase };
