import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";

const MIGRATION = "202611300001_grant_received_completed";

// Applies every local migration except the new one, seeds grant rows, then
// applies the new migration and checks it standardises "Received" into
// "Completed" without touching anything else — including the case where one
// person holds both a "Received" and a "Completed" grant for the same
// scheme, which must not collide (GrantApplication has no uniqueness
// constraint, only indexes).
test("grant Received status migrates to Completed", () => {
  const path = resolve("data", `grant-status-migration-${randomUUID()}.db`),
    d = new DatabaseSync(path);
  for (const name of readdirSync("prisma/migrations").sort()) {
    if (name === MIGRATION || name === "migration_lock.toml") continue;
    d.exec(readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8"));
  }
  d.exec(`INSERT INTO Person(id,kind,memberId,updatedAt) VALUES('p','Member','MIGRATION-FAKE',CURRENT_TIMESTAMP);
 INSERT INTO SupportScheme(id,name) VALUES('scheme-a','HCG');
 INSERT INTO SupportScheme(id,name) VALUES('scheme-b','South West');
 INSERT INTO GrantApplication(id,schemeId,personId,status,updatedAt) VALUES('g-received','scheme-a','p','Received',CURRENT_TIMESTAMP);
 INSERT INTO GrantApplication(id,schemeId,personId,status,updatedAt) VALUES('g-completed','scheme-a','p','Completed',CURRENT_TIMESTAMP);
 INSERT INTO GrantApplication(id,schemeId,personId,status,updatedAt) VALUES('g-receiving','scheme-b','p','Receiving',CURRENT_TIMESTAMP);
 INSERT INTO GrantApplication(id,schemeId,personId,status,updatedAt) VALUES('g-submitted','scheme-b','p','Submitted',CURRENT_TIMESTAMP);`);
  d.exec(
    readFileSync(
      `prisma/migrations/${MIGRATION}/migration.sql`,
      "utf8",
    ),
  );
  const rows = d
    .prepare(`SELECT id, status FROM "GrantApplication" ORDER BY id`)
    .all() as { id: string; status: string }[];
  assert.deepEqual(
    rows.map((r) => [r.id, r.status]),
    [
      ["g-completed", "Completed"],
      ["g-received", "Completed"],
      ["g-receiving", "Receiving"],
      ["g-submitted", "Submitted"],
    ],
  );
  assert.equal(
    d.prepare(`SELECT COUNT(*) AS n FROM "GrantApplication"`).get()?.n,
    4,
  );
  assert.equal(
    d.prepare("PRAGMA integrity_check").get()?.integrity_check,
    "ok",
  );
  assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(), []);
  d.close();
});

test("local and cloud grant-status migrations are identical", () => {
  assert.equal(
    readFileSync(
      `prisma/migrations/${MIGRATION}/migration.sql`,
      "utf8",
    ),
    readFileSync(
      `prisma/cloud/migrations/${MIGRATION}/migration.sql`,
      "utf8",
    ),
  );
});
