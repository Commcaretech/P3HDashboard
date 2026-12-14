const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  desktopProgrammeEnvironment,
} = require("../../desktop/environment.cjs");
const {
  provisionedBroker,
  installDesktopNetworkGuard,
} = require("../../desktop/programme-network.cjs");
const { Socket } = require("node:net");

const approved = {
  P3H_DESKTOP_PROGRAMME_SYNC: "true",
  P3H_DESKTOP_PROGRAMME_BROKER_URL: "https://catalogue.example.test/catalogue",
  P3H_DESKTOP_PROGRAMME_ACCESS_TOKEN: "fictional.access-token",
  P3H_DESKTOP_PROGRAMME_TOKEN_EXPIRES_AT: "2099-01-01T00:00:00Z",
};

test("desktop provisioning accepts only the managed broker and never forwards hosted credentials", () => {
  assert.equal(provisionedBroker({}), undefined);
  assert.deepEqual(
    desktopProgrammeEnvironment({
      ...approved,
      P3H_DESKTOP_PROGRAMME_SYNC: "false",
    }),
    { P3H_DESKTOP_PROGRAMME_SYNC: "false" },
  );
  assert.equal(provisionedBroker(approved)?.url.pathname, "/catalogue");
  const passed = desktopProgrammeEnvironment({
    ...approved,
    P3H_SYNC_SHARED_SECRET: "test-only",
    DATABASE_URL: "unrelated",
  });
  assert.deepEqual(passed, approved);
  for (const url of [
    "http://catalogue.example.test/catalogue",
    "https://127.0.0.1/catalogue",
    "https://catalogue.example.test:8443/catalogue",
    "https://test-user@catalogue.example.test/catalogue",
    "https://catalogue.example.test/catalogue?token=bad",
    "https://catalogue.example.test/catalogue#",
    "https://fictional.supabase.co/functions/v1/p3h-programmes",
    "https://catalogue.example.test/functions/v1/p3h-programmes",
  ])
    assert.equal(
      provisionedBroker({ ...approved, P3H_DESKTOP_PROGRAMME_BROKER_URL: url }),
      undefined,
    );
  assert.equal(
    provisionedBroker({
      ...approved,
      P3H_DESKTOP_PROGRAMME_ACCESS_TOKEN: "a\nb",
    }),
    undefined,
  );
  assert.equal(
    provisionedBroker({
      ...approved,
      P3H_DESKTOP_PROGRAMME_TOKEN_EXPIRES_AT: "2099-01-01",
    }),
    undefined,
  );
});

test("ordinary desktop caller cannot open an outbound socket even to the configured broker", () => {
  installDesktopNetworkGuard("127.0.0.1", approved);
  for (const host of ["catalogue.example.test", "other.example.test"])
    assert.throws(
      () => new Socket().connect({ host, port: 443 }),
      /restricted/,
    );
});
