import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prisma } from "@prisma/client";
import { staffTagContext, staffTagKey } from "../src/lib/staff-tags";

test("staff tags match whole tokens within the caregiver's centre and flag conflicting owners", async () => {
  const staff = [
    {
      id: "one",
      name: "Fictional One",
      role: "Staff",
      allCentres: false,
      allowedCentres: [{ centre: "Centre A" }],
    },
    {
      id: "two",
      name: "Fictional Two",
      role: "Staff",
      allCentres: false,
      allowedCentres: [{ centre: "Centre A" }, { centre: "Centre B" }],
    },
  ];
  const rows = [
    { key: staffTagKey("Centre A", "FAK"), value: "one" },
    { key: staffTagKey("Centre A", "ALIAS"), value: "one" },
    { key: staffTagKey("Centre A", "NEW"), value: "two" },
    { key: staffTagKey("Centre A", "LEFT"), value: "former" },
    { key: staffTagKey("Centre B", "FAK"), value: "two" },
  ];
  const tx = {
    appSetting: { findMany: async () => rows },
    user: { findMany: async () => staff },
  } as unknown as Prisma.TransactionClient;
  const mappings = await staffTagContext(tx, staff[0]);
  assert.equal(
    mappings.resolve("Centre A", "  fak ; alias | Language group").match?.id,
    "one",
  );
  assert.equal(mappings.resolve("Centre A", "FAK-like").match, null);
  assert.equal(mappings.resolve("Centre A", "Left").match, null);
  assert.match(mappings.resolve("Centre A", "Left").issue, /inactive/);
  assert.equal(mappings.resolve("Centre A", "FAK, NEW").match, null);
  assert.match(
    mappings.resolve("Centre A", "FAK, NEW").issue,
    /different people/,
  );
  assert.equal(mappings.resolve("Centre B", "FAK").match, null);
  assert.ok(
    mappings.mappings.every((mapping) => mapping.centre === "Centre A"),
  );
});
