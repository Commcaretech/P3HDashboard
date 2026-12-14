const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const https = require("node:https");
const {
  installDesktopNetworkGuard,
} = require("../../desktop/programme-network.cjs");

test("desktop defaults to the exact public catalogue and sends no credentials", async (t) => {
  t.mock.method(https, "request", (url, options, onResponse) => {
    assert.equal(
      url.origin + url.pathname,
      "https://ooikvirrjdmtfhdltamd.supabase.co/functions/v1/public-programme-catalogue",
    );
    assert.deepEqual(
      [...url.searchParams],
      [
        ["limit", "100"],
        ["cursor", "next-page"],
      ],
    );
    assert.deepEqual(options.headers, { Accept: "application/json" });
    assert.equal(options.method, "GET");
    assert.equal(options.rejectUnauthorized, true);
    const response = Readable.from([Buffer.from('{"ok":true}')]);
    response.statusCode = 200;
    response.headers = { "content-type": "application/json" };
    const request = new EventEmitter();
    request.end = () => onResponse(response);
    return request;
  });
  installDesktopNetworkGuard("127.0.0.1", {});
  const feed = Reflect.get(
    globalThis,
    Symbol.for("p3h.desktop.programme-feed"),
  );
  assert.equal(feed.source, "program-spacebooking-public");
  assert.equal(feed.expiresAt, undefined);
  assert.deepEqual(
    await (await feed.fetchPage("next-page", AbortSignal.timeout(1000))).json(),
    { ok: true },
  );
});
