const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { createServer } = require("node:https");
const { randomBytes, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
} = require("node:fs/promises");
const { DatabaseSync } = require("node:sqlite");
const { tmpdir } = require("node:os");
const { dirname, join, resolve } = require("node:path");
const Excel = require("exceljs");
require("tsx/cjs");
const { surveyHeaders } = require("../../src/lib/survey-parser.ts");
const {
  localEnvironment,
  sqliteUrl,
} = require("../../desktop/environment.cjs");
const { initializeDatabase } = require("../../desktop/initialize.cjs");
const { inspectDatabase } = require("../../desktop/storage.cjs");

const resources = resolve(".desktop/p3h");
const password = randomBytes(24).toString("base64url");

async function launch(database, version = "1.0.0", { env, preload } = {}) {
  const key = randomBytes(32).toString("hex");
  const child = spawn(
    join(resources, "runtime", "node.exe"),
    [
      ...(preload ? ["--require", preload] : []),
      join(resources, "backend", "backend.cjs"),
      resources,
      database,
      version,
    ],
    {
      cwd: resources,
      env: {
        ...localEnvironment(),
        ...env,
        DATABASE_URL: sqliteUrl(database),
        P3H_DESKTOP_KEY: key,
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      windowsHide: true,
    },
  );
  let diagnostics = "";
  child.stderr.on("data", (data) => {
    diagnostics += data;
  });
  child.stdout.resume();
  const exited = once(child, "exit");
  const [initial] = await Promise.race([
    once(child, "message"),
    exited.then(() => {
      throw new Error("Backend exited before readiness. " + diagnostics);
    }),
  ]);
  const stop = async () => {
    if (child.connected) child.disconnect();
    await exited;
  };
  let cookie = "";
  return {
    origin: initial.origin,
    status: initial.status,
    diagnostics: () => diagnostics,
    stop,
    async request(path, data, expected = 200) {
      const headers = {
        "X-P3H-Desktop-Key": key,
        Origin: initial.origin,
        Cookie: cookie,
      };
      if (data && !(data instanceof FormData))
        headers["Content-Type"] = "application/json";
      const response = await fetch(initial.origin + path, {
        method: data ? "POST" : "GET",
        headers,
        body:
          data instanceof FormData
            ? data
            : data
              ? JSON.stringify(data)
              : undefined,
        signal: AbortSignal.timeout(25_000),
      });
      assert.equal(
        response.status,
        expected,
        path +
          " returned HTTP " +
          response.status +
          (response.status === expected
            ? ""
            : ": " + (await response.clone().text())),
      );
      if (response.headers.has("set-cookie"))
        cookie = response.headers.get("set-cookie").split(";")[0];
      return response;
    },
  };
}

test(
  "packaged backend starts, imports names and NCSS, verifies backups and restores across restarts",
  { timeout: 150_000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "P3H fictional % # desktop "));
    const database = join(root, "profile-one", "data", "p3h.db");
    let app;
    try {
      app = await launch(database);
      assert.equal(app.status, "ready", app.diagnostics());
      assert.equal(new URL(app.origin).hostname, "127.0.0.1");
      assert.equal((await fetch(app.origin + "/api/auth")).status, 403);
      const user = { username: "fake-admin", name: "Fictional Administrator" };
      assert.equal((await (await app.request("/api/auth")).json()).setup, true);
      await app.request("/api/local-data", null, 401);
      await app.request(
        "/api/auth",
        { action: "setup", ...user, password: "x" },
        400,
      );
      await app.request("/api/auth", { action: "setup", ...user, password });
      const admin = await (await app.request("/api/auth")).json();
      assert.equal(
        (await (await app.request("/api/auth")).json()).desktop,
        true,
      );
      const home = await (await app.request("/")).text();
      assert.match(home, /P3H/);
      const staticURL = home.match(/(?:src|href)="(\/_next\/static\/[^"]+)"/);
      assert.ok(staticURL, "The dashboard references bundled static assets");
      await app.request(staticURL[1]);

      const workbook = new Excel.Workbook();
      const sheet = workbook.addWorksheet("People");
      sheet.addRow(["Member ID", "Name", "Centre (as client)", "Tags"]);
      sheet.addRow([
        "FAKE-001",
        "Fictional Member",
        "Centre Test",
        "FAK; Language group",
      ]);
      sheet.addRow(["FAKE-002", "Fictional Member", "Centre Test", "UNKNOWN"]);
      const form = new FormData();
      form.set(
        "file",
        new File([await workbook.xlsx.writeBuffer()], "fictional-members.xlsx"),
      );
      const parsed = await (await app.request("/api/import", form)).json();
      const mapping = Object.fromEntries(
        parsed.headers.map((key) => [key, key]),
      );
      const previewImport = async () =>
        (
          await app.request("/api/import", {
            ...parsed,
            mapping,
            action: "preview",
          })
        ).json();
      const unmapped = await previewImport();
      assert.equal(unmapped.rows[0].staffTag.match, null);
      await app.request("/api/import/staff-tags", {
        action: "save",
        centre: "Centre Test",
        tag: "fak",
        staffId: admin.user.id,
      });
      const preview = await previewImport();
      assert.equal(preview.rows[0].staffTag.match.id, admin.user.id);
      assert.equal(preview.rows[1].staffTag.match, null);
      const saved = await (
        await app.request("/api/import", {
          filename: parsed.filename,
          rows: preview.rows,
          action: "commit",
        })
      ).json();
      assert.equal(saved.created, 2);
      const list = await (await app.request("/api/people")).json();
      assert.equal(
        list.people.find((person) => person.memberId === "FAKE-001").assignedId,
        admin.user.id,
      );
      assert.equal(
        list.people.find((person) => person.memberId === "FAKE-002").assignedId,
        null,
      );
      const imported = new DatabaseSync(database, { readOnly: true });
      try {
        assert.equal(
          imported.prepare("SELECT tags FROM Person WHERE memberId = ?")
            .get("FAKE-001").tags,
          "FAK; Language group",
        );
      } finally {
        imported.close();
      }
      assert.deepEqual(
        list.people.map((person) => person.name),
        ["Fictional Member", "Fictional Member"],
      );

      const backup = await (
        await app.request("/api/local-data", { action: "create" })
      ).json();
      const filename = backup.files.find((name) => name.includes("-manual-"));
      assert.ok(filename);
      assert.ok(backup.files.some((name) => name.includes("-member-import-")));
      await app.request("/api/local-data", { action: "verify", filename });
      await app.request(
        "/api/local-data",
        { action: "restore", filename, confirmation: "" },
        400,
      );

      const csv = (cells) =>
        cells.map((value) => '"' + value.replaceAll('"', '""') + '"').join(",");
      const row = [
        randomUUID(),
        "13/11/2026 10:00",
        "Fictional Member",
        "01/01/1960",
        "At the start of / Before the programme",
        "Yes",
        ...Array(26).fill("3"),
        ...Array(6).fill("2"),
      ];
      const survey = await (
        await app.request("/api/surveys", {
          action: "import",
          centre: "Centre Test",
          files: [
            {
              name: "fictional.csv",
              language: "English",
              content: [csv(surveyHeaders), csv(row)].join("\n"),
            },
          ],
        })
      ).json();
      assert.equal(survey.batches[0].saved, 1);
      assert.equal(survey.batches[0].linked, 0);
      const afterSurvey = await (await app.request("/api/local-data")).json();
      assert.ok(
        afterSurvey.files.some((name) => name.includes("-survey-import-")),
      );

      await app.stop();
      app = await launch(database, "1.0.1");
      assert.equal(app.status, "ready", app.diagnostics());
      assert.equal(
        (await (await app.request("/api/auth")).json()).setup,
        false,
      );
      await app.request("/api/auth", {
        action: "login",
        identifier: user.username,
        password,
      });
      const latest = await (await app.request("/api/local-data")).json();
      assert.equal(latest.version, "1.0.1");
      assert.equal(
        (await (await app.request("/api/people")).json()).people.length,
        2,
      );
      const restored = await (
        await app.request("/api/local-data", {
          action: "restore",
          filename,
          confirmation: "RESTORE",
        })
      ).json();
      assert.equal(restored.restorePending, true);
      await app.stop();

      app = await launch(database);
      assert.equal(app.status, "ready", app.diagnostics());
      await app.request("/api/auth", {
        action: "login",
        identifier: user.username,
        password,
      });
      const afterRestore = await (await app.request("/api/local-data")).json();
      assert.equal(afterRestore.restorePending, false);
      assert.ok(
        afterRestore.files.some((name) => name.includes("-before-restore-")),
      );
      const history = await (
        await app.request("/api/surveys?view=history")
      ).json();
      assert.deepEqual(history.rows ?? history, []);
      await app.stop();

      const separate = join(root, "profile-two", "data", "p3h.db");
      app = await launch(separate);
      assert.equal(app.status, "ready", app.diagnostics());
      assert.equal((await (await app.request("/api/auth")).json()).setup, true);
      await app.stop();

      await rename(database, database + ".missing");
      app = await launch(database);
      assert.equal(app.status, "startup-failed");
      assert.ok(
        !(await readdir(join(root, "profile-one", "data"))).includes("p3h.db"),
      );
    } finally {
      if (app) await app.stop();
      await rm(root, { recursive: true, force: true });
    }
  },
);

test(
  "upgrading a prior schema keeps existing records and a verified pre-upgrade copy",
  { timeout: 90_000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "P3H fictional upgrade "));
    try {
      const staged = join(resources, "migration", "prisma");
      const original = join(root, "migration", "prisma");
      const available = (
        await readdir(join(staged, "migrations"), { withFileTypes: true })
      )
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      const latest = available.at(-1);
      await mkdir(original, { recursive: true });
      await cp(staged, original, {
        recursive: true,
        filter: (source) => !source.split(/[\\/]/).includes(latest),
      });
      await symlink(
        join(resources, "migration", "node_modules"),
        join(root, "migration", "node_modules"),
        "junction",
      );

      const database = join(root, "data", "p3h.db");
      await initializeDatabase(database, root);
      const older = new DatabaseSync(database);
      try {
        older
          .prepare(
            "INSERT INTO Person (id, kind, memberId, name, updatedAt) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)",
          )
          .run(
            "fictional-upgrade-id",
            "Member",
            "FAKE-UPGRADE",
            "Fictional Upgrade Member",
          );
      } finally {
        older.close();
      }

      await initializeDatabase(database, resources);
      assert.ok(inspectDatabase(database).has(latest));
      const upgraded = new DatabaseSync(database, { readOnly: true });
      try {
        assert.equal(
          upgraded
            .prepare("SELECT name FROM Person WHERE memberId = ?")
            .get("FAKE-UPGRADE").name,
          "Fictional Upgrade Member",
        );
      } finally {
        upgraded.close();
      }
      const backups = join(root, "backups");
      const saved = (await readdir(backups)).find((file) =>
        file.includes("-before-migration-"),
      );
      assert.ok(saved);
      assert.ok(!inspectDatabase(join(backups, saved)).has(latest));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test(
  "staged desktop uses a scoped HTTPS broker and keeps its SQLite catalogue offline",
  { timeout: 140_000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "P3H fictional catalogue "));
    let app, server;
    try {
      const cert = join(root, "test-cert.pem");
      const key = join(root, "test-key.pem");
      const opensslArgs = [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-keyout",
        key,
        "-out",
        cert,
        "-subj",
        "/CN=catalogue.example.test",
        "-addext",
        "subjectAltName=DNS:catalogue.example.test",
      ];
      try {
        execFileSync("openssl.exe", opensslArgs, { stdio: "ignore" });
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        // Git for Windows also provides OpenSSL on local machines where it is off PATH.
        const execPath = execFileSync("git", ["--exec-path"], {
          encoding: "utf8",
        }).trim();
        const gitRoot = dirname(dirname(dirname(execPath)));
        execFileSync(
          join(gitRoot, "mingw64", "bin", "openssl.exe"),
          opensslArgs,
          { stdio: "ignore" },
        );
      }

      const programme = (name, key) => ({
        sourceProgrammeKey: key,
        name,
        centreId: "GLOW_BB",
        category: "Exercise",
        programmeType: "Fitness",
        sourceStatus: "scheduled",
        sourceUpdatedAt: null,
        recurrence: null,
        fragmentIndex: 0,
        fragmentCount: 1,
        occurrences: [],
        scheduleTemplates: [],
      });
      const requests = [];
      const accessToken = randomBytes(32).toString("hex");
      let result = "success";
      server = createServer(
        { key: await readFile(key), cert: await readFile(cert) },
        (req, res) => {
          const url = new URL(req.url, "https://catalogue.example.test");
          const cursor = url.searchParams.get("cursor");
          requests.push({
            method: req.method,
            path: url.pathname,
            query: [...url.searchParams.keys()],
            cursor,
            correctAuth: req.headers.authorization === "Bearer " + accessToken,
            master: Boolean(req.headers["x-p3h-sync-token"]),
            local: Boolean(
              req.headers.cookie ||
              req.headers.origin ||
              req.headers["x-p3h-desktop-key"],
            ),
          });
          if (result === "timeout") return;
          if (result === "expired")
            return res.writeHead(401).end("internal broker diagnostic");
          res.writeHead(200, { "Content-Type": "application/json" }).end(
            JSON.stringify({
              version: 1,
              source: "program-spacebooking",
              generatedAt: new Date().toISOString(),
              items: cursor
                ? [programme("Fictional Walking", "walking")]
                : [programme("Fictional Balance", "balance")],
              page: {
                hasMore: !cursor,
                nextCursor: cursor ? null : "next-test-page",
              },
            }),
          );
        },
      );
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

      const database = join(root, "data", "p3h.db");
      const identity = {
        name: "Fictional Programme Admin",
        username: "fake-programme-admin",
      };
      app = await launch(database, "1.1.0", {
        preload: resolve("tests/desktop/fictional-broker-network.cjs"),
        env: {
          NODE_EXTRA_CA_CERTS: cert,
          P3H_TEST_BROKER_PORT: String(server.address().port),
          P3H_DESKTOP_PROGRAMME_SYNC: "true",
          P3H_DESKTOP_PROGRAMME_BROKER_URL:
            "https://catalogue.example.test/catalogue",
          P3H_DESKTOP_PROGRAMME_ACCESS_TOKEN: accessToken,
          P3H_DESKTOP_PROGRAMME_TOKEN_EXPIRES_AT: new Date(
            Date.now() + 600000,
          ).toISOString(),
          P3H_SYNC_SHARED_SECRET: randomBytes(32).toString("hex"),
        },
      });
      assert.equal(app.status, "ready", app.diagnostics());
      await app.request("/api/auth", {
        action: "setup",
        ...identity,
        password,
      });
      const before = await (await app.request("/api/programmes/sync")).json();
      assert.equal(before.configuration, "Configured");
      assert.equal(before.lastSuccess, null);
      await app.request("/api/programmes/catalogue");
      assert.equal(requests.length, 0);

      const first = await (
        await app.request("/api/programmes/sync", {})
      ).json();
      assert.equal(first.created, 2);
      assert.deepEqual(
        requests.map((request) => request.cursor),
        [null, "next-test-page"],
      );
      for (const request of requests) {
        assert.equal(request.path, "/catalogue");
        assert.equal(request.method, "GET");
        assert.deepEqual(
          request.query,
          request.cursor ? ["limit", "cursor"] : ["limit"],
        );
        assert.equal(request.correctAuth, true);
        assert.equal(request.master, false);
        assert.equal(request.local, false);
      }

      result = "expired";
      const refused = await (
        await app.request("/api/programmes/sync", {}, 502)
      ).text();
      assert.match(refused, /rejected the integration credentials/);
      assert.doesNotMatch(refused, /internal broker diagnostic/);
      result = "timeout";
      const offline = await (
        await app.request("/api/programmes/sync", {}, 502)
      ).text();
      assert.match(offline, /Saved programmes are still available/);
      await app.stop();

      app = await launch(database);
      assert.equal(app.status, "ready", app.diagnostics());
      await app.request("/api/auth", {
        action: "login",
        identifier: identity.username,
        password,
      });
      const status = await (await app.request("/api/programmes/sync")).json();
      assert.equal(status.configuration, "Configured");
      assert.ok(status.lastSuccess);
      assert.equal(
        status.history.filter((run) => run.status === "Failed").length,
        2,
      );
      assert.doesNotMatch(JSON.stringify(status), /catalogue.example.test/);
      const catalogue = await (
        await app.request("/api/programmes/catalogue")
      ).json();
      assert.deepEqual(
        catalogue.rows.map((p) => [p.name, p.centre, p.registrationStatus]),
        [
          ["Fictional Balance", "GLOW Bukit Batok", "Unverified"],
          ["Fictional Walking", "GLOW Bukit Batok", "Unverified"],
        ],
      );
      assert.equal(requests.length, 4);
    } finally {
      if (app) await app.stop();
      if (server) await new Promise((resolve) => server.close(resolve));
      await rm(root, { recursive: true, force: true });
    }
  },
);
