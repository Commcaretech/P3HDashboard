const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { mkdtemp, rm, stat } = require("node:fs/promises");
const { resolve, join } = require("node:path");
const { tmpdir } = require("node:os");
const { _electron: electron } = require("playwright");

test(
  "Windows Electron window uses its isolated local backend and shuts it down",
  { timeout: 120_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), "P3H test profile "));
    const executablePath = resolve(
      "artifacts/desktop/win-unpacked/P3H Dashboard.exe",
    );
    const env = {
      ...process.env,
      LOCALAPPDATA: profile,
      APPDATA: profile,
      P3H_DESKTOP_PROGRAMME_SYNC: "true",
      P3H_DESKTOP_PROGRAMME_ACCESS_TOKEN: "fictional-window-test-token",
    };
    delete env.P3H_DESKTOP_PROGRAMME_BROKER_URL;
    delete env.P3H_DESKTOP_PROGRAMME_TOKEN_EXPIRES_AT;
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    let desktop;
    let hits = 0;
    const outside = createServer((_request, response) => {
      hits++;
      response.end("outside");
    });
    try {
      await new Promise((done) => outside.listen(0, "127.0.0.1", done));
      const blocked = "http://127.0.0.1:" + outside.address().port + "/";
      desktop = await electron.launch({ executablePath, env, timeout: 60_000 });
      const page = await desktop.firstWindow();
      await page
        .getByRole("heading", { name: "Set up your workspace" })
        .waitFor({ timeout: 90_000 });
      const origin = new URL(page.url()).origin;
      assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.equal(
        await desktop.evaluate(
          () => "P3H_DESKTOP_PROGRAMME_ACCESS_TOKEN" in process.env,
        ),
        false,
      );
      const prefs = await desktop.evaluate(({ BrowserWindow }) => {
        const preferences =
          BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
        return {
          nodeIntegration: preferences.nodeIntegration,
          contextIsolation: preferences.contextIsolation,
          sandbox: preferences.sandbox,
        };
      });
      assert.deepEqual(prefs, {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      });
      assert.equal((await fetch(origin + "/api/auth")).status, 403);

      const duplicate = spawn(executablePath, [], {
        env,
        stdio: "ignore",
        windowsHide: true,
      });
      const [exitCode] = await once(duplicate, "exit");
      assert.equal(exitCode, 0);

      const requests = [];
      const password = randomBytes(24).toString("base64url");
      page.on("request", (request) => requests.push(request.url()));
      await page.getByLabel("Your name").fill("Fictional Administrator");
      await page.getByLabel("Username", { exact: true }).fill("fake-admin");
      await page
        .getByLabel("Password", { exact: true })
        .fill(password);
      await page.getByRole("button", { name: "Create administrator" }).click();
      await page
        .getByRole("heading", { name: "P3H Dashboard", exact: true })
        .waitFor();
      await page.getByText("Local Edition", { exact: true }).waitFor();
      await page.getByRole("link", { name: "Programmes", exact: true }).click();
      await page
        .getByRole("heading", { name: "ActivityHub", exact: true })
        .waitFor();
      const sync = page.getByRole("button", { name: "Sync Now", exact: true });
      await sync.waitFor();
      assert.equal(await sync.isDisabled(), true);
      await page
        .getByText(
          "ActivityHub sync is off. Ask IT to configure the approved integration service.",
        )
        .waitFor();
      await page
        .getByRole("link", { name: "Account settings", exact: true })
        .click();
      await page
        .getByRole("heading", { name: "Local Data Management" })
        .waitFor();
      const staffTags = page.getByRole("region", {
        name: "Staff tag mappings",
      });
      await staffTags
        .getByLabel("Centre", { exact: true })
        .fill("Fictional Centre");
      await staffTags.getByLabel("Staff tag", { exact: true }).fill("FAK");
      await staffTags
        .getByLabel("Staff account", { exact: true })
        .selectOption({ label: "Fictional Administrator" });
      await staffTags.getByRole("button", { name: "Save mapping" }).click();
      await staffTags.getByText("Staff tag mapping saved.").waitFor();
      await page.getByRole("button", { name: "Create backup" }).click();
      await page.getByText("Verified backup created.").waitFor();
      const recovery = page.getByRole("region", { name: "Password recovery" });
      await recovery.getByLabel("Current password for recovery").fill(password);
      await recovery.getByRole("button", { name: "Create recovery code" }).click();
      const codeInput = recovery.getByLabel("One-time recovery code");
      await codeInput.waitFor();
      const code = await codeInput.inputValue();
      assert.equal(code.length, 32);
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await page.getByRole("button", { name: "Forgot password?" }).click();
      const newPassword = randomBytes(24).toString("base64url");
      await page.getByLabel("Email or username", { exact: true }).fill("fake-admin");
      await page.getByLabel("Recovery code", { exact: true }).fill(code);
      await page.getByLabel("New password", { exact: true }).fill(newPassword);
      await page.getByLabel("Confirm new password", { exact: true }).fill(newPassword);
      await page.getByRole("button", { name: "Reset password", exact: true }).click();
      await page.getByText("Password reset.", { exact: false }).waitFor();
      await page.getByLabel("Email or username", { exact: true }).fill("fake-admin");
      await page.getByLabel("Password", { exact: true }).fill(newPassword);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByRole("heading", { name: "P3H Dashboard", exact: true }).waitFor();
      assert.ok(requests.length > 0);
      assert.ok(requests.every((url) => url.startsWith(origin + "/")));

      const fetched = await page.evaluate(
        (url) =>
          fetch(url).then(
            () => true,
            () => false,
          ),
        blocked,
      );
      assert.equal(fetched, false);
      const navigation = await desktop.evaluate(({ BrowserWindow }, url) => {
        const contents = BrowserWindow.getAllWindows()[0].webContents;
        return new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("Missing navigation event.")),
            5000,
          );
          contents.once("will-frame-navigate", (event) => {
            clearTimeout(timer);
            resolve({
              target: event.url,
              prevented: event.defaultPrevented,
              current: contents.getURL(),
            });
          });
          contents
            .executeJavaScript(
              `window.location.href = ${JSON.stringify(url)}; void 0`,
            )
            .catch(reject);
        });
      }, blocked);
      assert.equal(navigation.target, blocked);
      assert.equal(navigation.prevented, true);
      assert.ok(navigation.current.startsWith(origin + "/"));
      assert.equal(hits, 0);

      await desktop.close();
      desktop = null;
      await assert.rejects(
        fetch(origin + "/api/health", { signal: AbortSignal.timeout(3000) }),
      );
      assert.ok(
        (await stat(join(profile, "P3HDashboard", "data", "p3h.db"))).size > 0,
      );
    } finally {
      if (desktop) await desktop.close();
      outside.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
);
