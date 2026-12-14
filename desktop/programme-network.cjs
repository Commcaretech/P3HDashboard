const { AsyncLocalStorage } = require("node:async_hooks");
const https = require("node:https");
const { isIP, Socket } = require("node:net");
const { Readable } = require("node:stream");
const publicCatalogueURL =
  "https://ooikvirrjdmtfhdltamd.supabase.co/functions/v1/public-programme-catalogue";

function provisionedBroker(env) {
  if (env.P3H_DESKTOP_PROGRAMME_SYNC !== "true") return;
  try {
    const url = new URL(env.P3H_DESKTOP_PROGRAMME_BROKER_URL);
    const token = env.P3H_DESKTOP_PROGRAMME_ACCESS_TOKEN;
    const expiry = env.P3H_DESKTOP_PROGRAMME_TOKEN_EXPIRES_AT || "";
    const expiresAt = Date.parse(expiry);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.href.includes("?") ||
      url.href.includes("#") ||
      isIP(url.hostname) ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname) ||
      /(?:^|\.)supabase\.(?:co|in)$/i.test(url.hostname) ||
      /\/functions\/v1\/p3h-programmes\/?$/i.test(
        decodeURIComponent(url.pathname),
      ) ||
      !token ||
      !/^[A-Za-z0-9._~+/-]+={0,2}$/.test(token) ||
      token.length > 8192 ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(expiry) ||
      !Number.isFinite(expiresAt)
    )
      return;
    return { url, token, expiresAt };
  } catch {
    // Bad provisioning leaves the local workspace available.
  }
}

function installDesktopNetworkGuard(loopback, env = process.env) {
  const catalogue =
    env.P3H_DESKTOP_PROGRAMME_SYNC === undefined
      ? {
          url: new URL(publicCatalogueURL),
          source: "program-spacebooking-public",
        }
      : provisionedBroker(env);
  const programmeRequest = new AsyncLocalStorage();
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (
      !options ||
      typeof options !== "object" ||
      options.path ||
      (options.host !== loopback &&
        !(
          programmeRequest.getStore() &&
          options.host === catalogue?.url.hostname &&
          Number(options.port) === 443
        ))
    ) {
      throw new Error("Desktop backend connections are restricted.");
    }
    return connect.apply(this, args);
  };
  if (!catalogue) return;
  Object.defineProperty(globalThis, Symbol.for("p3h.desktop.programme-feed"), {
    value: Object.freeze({
      expiresAt: catalogue.expiresAt,
      source: catalogue.source,
      fetchPage(cursor, signal) {
        if (
          catalogue.expiresAt !== undefined &&
          catalogue.expiresAt <= Date.now()
        )
          return Promise.resolve(new Response(null, { status: 401 }));
        const url = new URL(catalogue.url);
        url.searchParams.set("limit", "100");
        if (cursor) url.searchParams.set("cursor", cursor);
        // A one-use HTTPS request keeps the scoped socket permission and
        // credential out of the global fetch connection pool.
        return programmeRequest.run(
          true,
          () =>
            new Promise((resolve, reject) => {
              const request = https.request(
                url,
                {
                  agent: false,
                  method: "GET",
                  rejectUnauthorized: true,
                  signal,
                  headers: {
                    Accept: "application/json",
                    ...(catalogue.token
                      ? { Authorization: "Bearer " + catalogue.token }
                      : {}),
                  },
                },
                (response) => {
                  const status = response.statusCode || 502;
                  const json = /^application\/json(?:\s*;|$)/i.test(
                    response.headers["content-type"] || "",
                  );
                  const encoding = response.headers["content-encoding"];
                  if (
                    status !== 200 ||
                    !json ||
                    (encoding && encoding !== "identity")
                  ) {
                    response.destroy();
                    resolve(
                      new Response(null, {
                        status: [401, 403, 409, 429].includes(status)
                          ? status
                          : 502,
                      }),
                    );
                    return;
                  }
                  resolve(
                    new Response(
                      Readable.toWeb(response, {
                        strategy: {
                          highWaterMark: 64_000,
                          size: (chunk) => chunk.byteLength,
                        },
                      }),
                    ),
                  );
                },
              );
              request.on("error", reject);
              request.end();
            }),
        );
      },
    }),
  });
}

module.exports = { installDesktopNetworkGuard, provisionedBroker };
