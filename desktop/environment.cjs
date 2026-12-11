const { isAbsolute, win32 } = require("node:path");

function sqliteUrl(databasePath) {
  if (
    !isAbsolute(databasePath) ||
    (process.platform === "win32" && !/^[a-z]:[\\/]/i.test(databasePath))
  ) {
    throw new Error(
      "The desktop database requires an absolute local file path.",
    );
  }
  const path =
    process.platform === "win32"
      ? win32.normalize(databasePath).replaceAll("\\", "/")
      : databasePath;
  if (path.includes("?"))
    throw new Error(
      "The desktop storage path contains unsupported characters.",
    );
  return "file:" + path;
}

function localEnvironment() {
  const environment = {};
  for (const key of [
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "LOCALAPPDATA",
    "APPDATA",
  ]) {
    if (process.env[key]) environment[key] = process.env[key];
  }
  return {
    ...environment,
    NODE_ENV: "production",
    P3H_DESKTOP: "1",
    NEXT_TELEMETRY_DISABLED: "1",
    PRISMA_HIDE_UPDATE_MESSAGE: "1",
    CHECKPOINT_DISABLE: "1",
    DO_NOT_TRACK: "1",
    NO_PROXY: "*",
    COOKIE_SECURE: "false",
  };
}

module.exports = { sqliteUrl, localEnvironment };
