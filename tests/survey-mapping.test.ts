import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { surveyHeaders, parseSurveyCSV } from "../src/lib/survey-parser";
const file = resolve("data", `survey-mapping-${randomUUID()}.db`);
process.env.DATABASE_URL = `file:${file}`;
new DatabaseSync(file).close();
execFileSync(
  process.execPath,
  ["node_modules/prisma/build/index.js", "migrate", "deploy"],
  { env: process.env, stdio: "pipe" },
);
const { db } = await import("../src/lib/db");
const { importSurveys, manageSurveyAlias, previewSurveys } = await import(
  "../src/lib/surveys"
);
const {
  previewSurveyMappings,
  confirmSurveyMappings,
  mappingStats,
  parseMappingSheet,
  classifyMappingRows,
  buildMappingTemplate,
} = await import("../src/lib/survey-mapping");
after(() => db.$disconnect());
// Every test uses its own centre: the tests share one database, and
// verified aliases are centre-scoped, so a shared centre would let one
// test's mappings leak into another's.
const freshCentre = () => `Centre ${randomUUID()}`;
const actor = async (role = "Staff", centre = freshCentre()) =>
  db.user.create({
    data: {
      username: randomUUID(),
      name: "Fictional Staff",
      passwordHash: "test-only",
      role,
      allCentres: role === "Admin",
      allowedCentres: { create: [{ centre }] },
    },
    include: { allowedCentres: true },
  });
const caregiver = async (
  centre: string,
  dob: Date | null = new Date("1960-01-01"),
) =>
  db.person.create({
    data: {
      kind: "Member",
      memberId: `FAKE-${randomUUID()}`,
      name: "Fictional Caregiver",
      centre,
      dob,
    },
  });
const mappingBook = async (
  rows: (string | number | null)[][],
  headers: string[] = [
    "Survey name / initials (as in survey)",
    "Member ID",
    "Date of birth (DD/MM/YYYY) - optional",
    "Notes (optional)",
  ],
) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Mapping");
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");
};
const q = (values: string[]) =>
  values.map((s) => '"' + s.replaceAll('"', '""') + '"').join(",");
const make = (id = randomUUID(), overrides: Record<number, string> = {}) =>
  q(
    [
      id,
      "13/11/2026 10:00",
      "Fictional Alias 00000000",
      "01/01/1960",
      "At the start of / Before the programme",
      "Yes",
      ...Array(26).fill("3"),
      ...Array(6).fill("2"),
    ].map((v, i) => overrides[i] ?? v),
  );
const payload = (rows: string[], centre: string) => ({
  centre,
  files: [
    {
      name: "fictional.csv",
      language: "English",
      content: [q(surveyHeaders), ...rows].join("\n"),
    },
  ],
});

test("mapping headers are detected across spellings and blank rows are skipped", async () => {
  const centre = freshCentre(),
    u = await actor("Staff", centre),
    p = await caregiver(centre),
    content = await mappingBook(
      [
        ["ABC", p.memberId],
        [null, null],
        ["", ""],
      ],
      ["Initials", "MemberID"],
    );
  const preview = await previewSurveyMappings(u, {
    centre,
    filename: "mapping.xlsx",
    content,
  });
  assert.equal(preview.columns.name, "Initials");
  assert.equal(preview.columns.memberId, "MemberID");
  assert.equal(preview.rows.length, 1);
  assert.equal(preview.rows[0].rowNumber, 2);
  assert.equal(preview.rows[0].status, "new");
});

test("missing name or Member ID columns are reported with the headers found", async () => {
  const centre = freshCentre(),
    u = await actor("Staff", centre),
    content = await mappingBook([["x", "y"]], ["Foo", "Bar"]);
  await assert.rejects(
    previewSurveyMappings(u, {
      centre,
      filename: "mapping.xlsx",
      content,
    }),
    /Could not find the survey name and Member ID columns\. Found headers: Foo, Bar/,
  );
});

test("duplicate rows for the same member save once and read back as already saved", async () => {
  const centre = freshCentre(),
    u = await actor("Staff", centre),
    p = await caregiver(centre),
    input = {
      centre,
      filename: "mapping.xlsx",
      content: await mappingBook([
        ["ABC", p.memberId],
        ["ABC", p.memberId],
      ]),
    };
  const preview = await previewSurveyMappings(u, input);
  assert.deepEqual(preview.summary, {
    total: 2,
    new: 1,
    already: 1,
    conflict: 0,
    unknown: 0,
    invalid: 0,
  });
  assert.match(preview.rows[1].reason, /Duplicate of row 2/);
  const first = await confirmSurveyMappings(u, input);
  assert.equal(first.saved, 1);
  assert.equal(first.error, null);
  const aliases = await db.personAlias.findMany({
    where: { personId: p.id },
  });
  assert.equal(aliases.length, 1);
  assert.equal(aliases[0].verified, true);
  assert.equal(aliases[0].source, "Mapping sheet");
  const second = await confirmSurveyMappings(u, input);
  assert.equal(second.saved, 0);
  assert.equal(second.summary.new, 0);
  assert.equal(second.summary.already, 2);
});

test("the same initials for two members conflict, and an alias already held by another member conflicts", async () => {
  const centre = freshCentre(),
    u = await actor("Staff", centre),
    p = await caregiver(centre),
    other = await caregiver(centre);
  const preview = await previewSurveyMappings(u, {
    centre,
    filename: "mapping.xlsx",
    content: await mappingBook([
      ["ABC", p.memberId],
      ["ABC", other.memberId],
    ]),
  });
  assert.equal(preview.summary.new, 1);
  assert.equal(preview.summary.conflict, 1);
  assert.match(preview.rows[1].reason, /different member/);
  const saved = await confirmSurveyMappings(u, {
    centre,
    filename: "mapping.xlsx",
    content: await mappingBook([
      ["ABC", p.memberId],
      ["ABC", other.memberId],
    ]),
  });
  assert.equal(saved.saved, 1);
  assert.equal(
    await db.personAlias.count({ where: { personId: other.id } }),
    0,
  );
  // A verified alias for one member blocks the same spelling for another.
  const blocked = await previewSurveyMappings(u, {
    centre,
    filename: "mapping.xlsx",
    content: await mappingBook([["ABC", other.memberId]]),
  });
  assert.equal(blocked.summary.conflict, 1);
  assert.match(blocked.rows[0].reason, /already mapped to another member/);
});

test("unknown Member IDs and invalid rows are left out, never saved", async () => {
  const centre = freshCentre(),
    u = await actor("Staff", centre),
    p = await caregiver(centre),
    input = {
      centre,
      filename: "mapping.xlsx",
      content: await mappingBook([
        ["ABC", "FAKE-does-not-exist"],
        ["", p.memberId],
        ["DEF", ""],
        ["GHI", p.memberId, "not a date"],
      ]),
    };
  const preview = await previewSurveyMappings(u, input);
  assert.deepEqual(preview.summary, {
    total: 4,
    new: 0,
    already: 0,
    conflict: 0,
    unknown: 1,
    invalid: 3,
  });
  const result = await confirmSurveyMappings(u, input);
  assert.equal(result.saved, 0);
  assert.equal(await db.personAlias.count({ where: { personId: p.id } }), 0);
});

test("birth-date mismatch is a conflict; a missing birth date on either side is fine", async () => {
  const centre = freshCentre(),
    u = await actor("Staff", centre),
    dated = await caregiver(centre, new Date("1960-01-01")),
    undated = await caregiver(centre, null),
    input = {
      centre,
      filename: "mapping.xlsx",
      content: await mappingBook([
        ["ABC", dated.memberId, "02/02/1961"],
        // Excel serial 21916 is 1960-01-01; numeric cells must still parse.
        ["DEF", undated.memberId, 21916],
        ["GHI", dated.memberId],
      ]),
    };
  const preview = await previewSurveyMappings(u, input);
  assert.equal(preview.rows[0].status, "conflict");
  assert.match(preview.rows[0].reason, /Birth date differs/);
  assert.equal(preview.rows[1].status, "new");
  assert.equal(preview.rows[1].dob, "1960-01-01");
  assert.equal(preview.rows[2].status, "new");
  const result = await confirmSurveyMappings(u, input);
  assert.equal(result.saved, 2);
});

test("the in-app template has the exact columns and parses through preview", async () => {
  const centre = freshCentre(),
    u = await actor("Staff", centre),
    buffer = await buildMappingTemplate();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(
    buffer as unknown as Parameters<typeof wb.xlsx.load>[0],
  );
  assert.deepEqual(
    wb.worksheets.map((w) => w.name),
    ["Mapping", "How to use"],
  );
  const sheet = parseMappingSheet(
    ["Survey name / initials (as in survey)", "Member ID", "Date of birth (DD/MM/YYYY) - optional", "Notes (optional)"],
    [
      { "Survey name / initials (as in survey)": "ABC", "Member ID": "CTH-XXXXXXXXXXXX", "Date of birth (DD/MM/YYYY) - optional": "01/01/1950", "Notes (optional)": "Example only - delete this row" },
    ],
    [2],
  );
  assert.equal(sheet.rows[0].normalized, "abc");
  assert.equal(sheet.rows[0].dob, "1950-01-01");
  // The template's placeholder Member IDs are unknown, so preview flags
  // them instead of saving anything.
  const preview = await previewSurveyMappings(u, {
    centre,
    filename: "survey-name-mapping-template.xlsx",
    content: buffer.toString("base64"),
  });
  assert.equal(preview.summary.total, 2);
  assert.equal(preview.summary.unknown, 2);
  assert.equal(preview.summary.new, 0);
});

test("a verified mapping links a survey at import and the summary reports it", async () => {
  const centre = freshCentre(),
    u = await actor("Staff", centre),
    p = await caregiver(centre),
    id = randomUUID();
  await confirmSurveyMappings(u, {
    centre,
    filename: "mapping.xlsx",
    content: await mappingBook([["ABC", p.memberId, "01/01/1960"]]),
  });
  const input = payload([make(id, { 2: "ABC", 3: "01/01/1960" })], centre);
  const preview = await previewSurveys(u, input);
  assert.equal(preview.files[0].autoLink, 1);
  const r = await db.$transaction((tx) => importSurveys(tx, u, input));
  assert.equal(r.batches[0].saved, 1);
  assert.equal(r.batches[0].linked, 1);
  const batch = await db.surveyImportBatch.findUniqueOrThrow({
    where: { id: r.batches[0].id },
  });
  assert.equal(
    (batch.summary as { linked: number }).linked,
    1,
  );
  const response = await db.surveyResponse.findFirstOrThrow({
    where: { sourceResponseId: id },
  });
  assert.equal(response.personId, p.id);
  assert.equal(response.confirmedMemberId, p.memberId);
  assert.equal(response.matchStatus, "Linked");
});

test("birth-date disagreement, a shared alias and no alias all stay unmatched", async () => {
  const centre = freshCentre(),
    u = await actor("Staff", centre),
    p = await caregiver(centre),
    other = await caregiver(centre);
  await confirmSurveyMappings(u, {
    centre,
    filename: "mapping.xlsx",
    content: await mappingBook([["ABC", p.memberId]]),
  });
  for (const person of [p, other])
    await db.$transaction((tx) =>
      manageSurveyAlias(tx, u, {
        personId: person.id,
        text: "Shared Alias",
        verified: true,
        notes: "Confirmed alias",
      }),
    );
  const dated = randomUUID(),
    shared = randomUUID(),
    plain = randomUUID();
  await db.$transaction((tx) =>
    importSurveys(
      tx,
      u,
      payload(
        [
          make(dated, { 2: "ABC", 3: "01/01/1961" }),
          make(shared, { 2: "Shared Alias", 3: "01/01/1960" }),
          make(plain, { 2: "No Such Alias", 3: "01/01/1960" }),
        ],
        centre,
      ),
    ),
  );
  const rows = await db.surveyResponse.findMany({
    where: { sourceResponseId: { in: [dated, shared, plain] } },
  });
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.personId === null));
  assert.ok(rows.every((r) => r.matchStatus === "Unmatched"));
  const mismatch = rows.find((r) => r.sourceResponseId === dated)!;
  assert.ok(
    (mismatch.warnings as string[]).some((w) =>
      w.includes("birth date differs"),
    ),
  );
});

test("mapping preview and confirm reject a read-only role and a foreign centre", async () => {
  const centre = freshCentre(),
    foreign = freshCentre(),
    reader = await actor("Viewer", centre),
    staff = await actor("Staff", centre),
    p = await caregiver(centre),
    input = {
      centre,
      filename: "mapping.xlsx",
      content: await mappingBook([["ABC", p.memberId]]),
    };
  await assert.rejects(previewSurveyMappings(reader, input), /permit/);
  await assert.rejects(confirmSurveyMappings(reader, input), /permit/);
  await assert.rejects(
    previewSurveyMappings(staff, { ...input, centre: foreign }),
    /centre permissions/,
  );
  await assert.rejects(
    confirmSurveyMappings(staff, { ...input, centre: foreign }),
    /centre permissions/,
  );
});

test("verified mapping counts are reported per centre", async () => {
  const centre = freshCentre(),
    other = freshCentre(),
    u = await actor("Staff", centre),
    p = await caregiver(centre);
  assert.equal((await mappingStats(u, centre)).verified, 0);
  await confirmSurveyMappings(u, {
    centre,
    filename: "mapping.xlsx",
    content: await mappingBook([["ABC", p.memberId]]),
  });
  assert.equal((await mappingStats(u, centre)).verified, 1);
  assert.equal((await mappingStats(u, other)).verified, 0);
});

test("the classifier is pure: it needs no database to rank the rules", () => {
  const member = {
    id: "person-1",
    memberId: "FAKE-1",
    centre: "Centre A",
    status: "Active",
    dob: new Date("1960-01-01"),
    deletedAt: null,
  };
  const rows = classifyMappingRows(
    "Centre A",
    [
      { rowNumber: 2, name: "ABC", normalized: "abc", memberId: "FAKE-1", dob: "1961-01-01", dobInvalid: false },
      { rowNumber: 3, name: "ABC", normalized: "abc", memberId: "FAKE-2", dob: "", dobInvalid: false },
    ],
    new Map([["FAKE-1", member]]),
    new Map(),
  );
  assert.equal(rows[0].status, "conflict");
  assert.equal(rows[1].status, "unknown");
});

test("sample NCSS exports parse, score completely, and carry identity fields in all three languages", () => {
  // Fixtures are copies of the sample set the user shared; NCSS_SAMPLE_DIR
  // can point at another copy of the same three files.
  const dir =
    process.env.NCSS_SAMPLE_DIR ?? resolve("tests/fixtures/ncss-sample");
  const files: [string, "English" | "Mandarin" | "Malay / Tamil", number][] = [
    ["English Survey Data.csv", "English", 8],
    ["Mandarin Survey Data.csv", "Mandarin", 10],
    ["Malay and Tamil Survey Data.csv", "Malay / Tamil", 8],
  ];
  for (const [name, language, eligible] of files) {
    const rows = parseSurveyCSV(readFileSync(resolve(dir, name), "utf8"), language);
    const ok = rows.filter((r) => !r.exclusion);
    assert.equal(ok.length, eligible, `${name} eligible rows`);
    for (const r of ok) {
      // Identity is the initials column plus the submitted birth-date text.
      // The sample uses two-digit years with month names, which the parser
      // deliberately never infers, so the date stays text with a warning.
      assert.ok(r.cleanedName, `${name} row ${r.rowNumber} has initials`);
      assert.ok(r.dobText, `${name} row ${r.rowNumber} has a birth date`);
      assert.equal(r.dob, null);
      assert.ok(
        (r.warnings ?? []).some((w) => w.includes("Birth date requires")),
        `${name} row ${r.rowNumber} flags its birth date for verification`,
      );
      assert.ok(
        r.scores && r.scores.overall !== null && r.scores.zbi !== null,
        `${name} row ${r.rowNumber} scores completely`,
      );
    }
  }
});
