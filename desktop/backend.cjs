const { createServer } = require("node:http");
const { timingSafeEqual } = require("node:crypto");
const { join } = require("node:path");
const { Socket } = require("node:net");
const { sqliteUrl } = require("./environment.cjs");
const { initializeDatabase } = require("./initialize.cjs");

const host = "127.0.0.1";
const [resources, databasePath, version] = process.argv.slice(2);
const secret = Buffer.from(process.env.P3H_DESKTOP_KEY || "");
delete process.env.P3H_DESKTOP_KEY;
if (
  !process.send ||
  secret.length !== 64 ||
  process.env.P3H_DESKTOP !== "1" ||
  process.env.DATABASE_URL !== sqliteUrl(databasePath) ||
  process.versions.node.split(".")[0] !== "24"
) {
  process.exit(1);
}
process.on("disconnect", () => process.exit(0));

// Guard Node HTTP, HTTPS and fetch socket connections in this dedicated child.
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (
    !first ||
    typeof first !== "object" ||
    first.path ||
    first.host !== host
  ) {
    throw new Error(
      "Desktop backend connections are restricted to IPv4 loopback.",
    );
  }
  return connect.apply(this, args);
};

async function start() {
  await initializeDatabase(databasePath, resources);
  const web = join(resources, "web");
  process.chdir(web);
  process.env.P3H_DESKTOP_DATABASE = databasePath;
  process.env.P3H_DESKTOP_VERSION = version;
  const settings = require(
    join(web, ".next", "required-server-files.json"),
  ).config;
  process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(settings);

  let handler;
  const server = createServer((request, response) => {
    const provided = Buffer.from(
      String(request.headers["x-p3h-desktop-key"] || ""),
    );
    if (
      request.headers.host !== new URL(process.env.APP_ORIGIN).host ||
      provided.length !== secret.length ||
      !timingSafeEqual(secret, provided)
    ) {
      response.writeHead(403).end();
      return;
    }
    delete request.headers["x-p3h-desktop-key"];
    if (!handler) {
      response.writeHead(503).end();
      return;
    }
    handler(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  server.on("upgrade", (_request, socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  const port = server.address().port;
  process.env.APP_ORIGIN = "http://" + host + ":" + port;
  const next = require(join(web, "node_modules", "next"))({
    dev: false,
    dir: web,
    hostname: host,
    port,
    conf: settings,
    httpServer: server,
  });
  await next.prepare();
  handler = next.getRequestHandler();
  const check = await fetch(process.env.APP_ORIGIN + "/api/health", {
    headers: { "x-p3h-desktop-key": secret.toString() },
    signal: AbortSignal.timeout(10_000),
  });
  if (!check.ok || (await check.json()).status !== "ok")
    throw new Error("Local database unavailable.");
  process.send({ status: "ready", origin: process.env.APP_ORIGIN });
}

start().catch(() => {
  process.send({ status: "startup-failed" }, () => process.exit(1));
});
