const { app, BrowserWindow, Menu, dialog, session } = require("electron");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { isAbsolute, join } = require("node:path");
const { mkdirSync } = require("node:fs");
const {
  localEnvironment,
  sqliteUrl,
  desktopProgrammeEnvironment,
  programmeEnvironmentKeys,
} = require("./environment.cjs");

// Hand managed credentials only to the backend. Chromium children inherit
// the main process environment when their processes start.
let programmeEnvironment = desktopProgrammeEnvironment();
for (const key of programmeEnvironmentKeys) delete process.env[key];

app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
app.commandLine.appendSwitch("disable-domain-reliability");
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("disable-sync");
app.commandLine.appendSwitch("disable-quic");
app.commandLine.appendSwitch("dns-prefetch-disable");
app.commandLine.appendSwitch(
  "host-resolver-rules",
  "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
);

const dataRoot =
  process.platform === "win32"
    ? join(process.env.LOCALAPPDATA || "", "P3HDashboard")
    : join(app.getPath("appData"), "P3HDashboard");
if (!isAbsolute(dataRoot)) {
  dialog.showErrorBox(
    "P3H Dashboard",
    "Windows could not locate your local application data folder.",
  );
  app.exit(1);
} else {
  const profile = join(dataRoot, "profile");
  mkdirSync(profile, { recursive: true });
  app.setPath("userData", profile);
  app.setAppUserModelId("org.commcaretech.p3hdashboard");
  if (!app.requestSingleInstanceLock()) app.quit();
  else run();
}

function run() {
  const databasePath = join(dataRoot, "data", "p3h.db");
  const resources = app.isPackaged
    ? join(process.resourcesPath, "p3h")
    : join(__dirname, "..", "p3h");
  const key = randomBytes(32).toString("hex");
  let window;
  let backend;
  let origin;
  let closing = false;
  let startupTimer;

  function unavailable(message) {
    if (closing) return;
    closing = true;
    clearTimeout(startupTimer);
    dialog.showErrorBox(
      "P3H Dashboard",
      message +
        "\nContact your administrator for help with local data and recovery.",
    );
    app.quit();
  }

  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    closing = true;
    clearTimeout(startupTimer);
    if (!backend?.connected) return;
    event.preventDefault();
    const stopTimer = setTimeout(() => backend.kill(), 3000);
    backend.once("exit", () => {
      clearTimeout(stopTimer);
      app.quit();
    });
    backend.disconnect();
  });

  app
    .whenReady()
    .then(async () => {
      // Keep native copy/paste shortcuts and standard accessibility without DevTools or external menu links.
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: "Edit",
            submenu: [
              { role: "undo" },
              { role: "redo" },
              { type: "separator" },
              { role: "cut" },
              { role: "copy" },
              { role: "paste" },
              { role: "selectAll" },
            ],
          },
        ]),
      );
      const isolated = session.fromPartition("p3h-local");
      isolated.setPermissionRequestHandler((_contents, _permission, callback) =>
        callback(false),
      );
      isolated.setPermissionCheckHandler(() => false);
      const allow = (url) => {
        try {
          return Boolean(origin && new URL(url).origin === origin);
        } catch {
          return false;
        }
      };
      isolated.webRequest.onBeforeRequest(({ url }, callback) => {
        callback({
          cancel:
            !allow(url) && !url.startsWith("data:") && !url.startsWith("blob:"),
        });
      });
      isolated.webRequest.onBeforeSendHeaders(
        ({ url, requestHeaders }, callback) => {
          if (allow(url)) requestHeaders["X-P3H-Desktop-Key"] = key;
          callback({ requestHeaders });
        },
      );
      window = new BrowserWindow({
        title: "P3H Dashboard",
        width: 1350,
        height: 900,
        minWidth: 650,
        minHeight: 540,
        webPreferences: {
          session: isolated,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          devTools: false,
          spellcheck: false,
          navigateOnDragDrop: false,
        },
      });
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      for (const event of [
        "will-navigate",
        "will-frame-navigate",
        "will-redirect",
      ]) {
        window.webContents.on(event, (navigation) => {
          if (!allow(navigation.url)) navigation.preventDefault();
        });
      }
      const loading =
        "<!doctype html><meta charset=utf-8><title>P3H Dashboard</title>" +
        "<body style='display:grid;place-content:center;min-height:95vh;background:#f6f9fb;color:#193146;font:18px system-ui'>" +
        "<h1>P3H Dashboard</h1><p role=status>Opening your local workspace...</p></body>";
      await window.loadURL(
        "data:text/html;charset=utf-8," + encodeURIComponent(loading),
      );
      if (closing) return;
      backend = spawn(
        join(resources, "runtime", "node.exe"),
        [
          join(resources, "backend", "backend.cjs"),
          resources,
          databasePath,
          app.getVersion(),
        ],
        {
          cwd: resources,
          env: {
            ...localEnvironment(),
            ...programmeEnvironment,
            DATABASE_URL: sqliteUrl(databasePath),
            P3H_DESKTOP_KEY: key,
          },
          stdio: ["ignore", "ignore", "ignore", "ipc"],
          windowsHide: true,
        },
      );
      programmeEnvironment = {};
      const startupError =
        "The local workspace could not start. Your saved records are kept in the local data folder.";
      startupTimer = setTimeout(() => unavailable(startupError), 120_000);
      backend.once("error", () => unavailable(startupError));
      backend.once("exit", () => unavailable("The local workspace stopped."));
      backend.on("message", ({ status, origin: address }) => {
        if (status === "startup-failed") unavailable(startupError);
        if (
          closing ||
          status !== "ready" ||
          !/^http:\/\/127\.0\.0\.1:\d+$/.test(address)
        )
          return;
        clearTimeout(startupTimer);
        origin = address;
        window.loadURL(origin).catch(() => unavailable(startupError));
      });
    })
    .catch(() => unavailable("P3H could not open its local workspace."));
}
