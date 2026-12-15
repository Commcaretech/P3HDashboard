import { Prisma } from "@prisma/client";
import ExcelJS from "exceljs";
import { z } from "zod";
import { db } from "./db";
import { AccessUser, centreAllowed, personScope } from "./access";
import { can, clean, parseDate } from "./domain";
import { chunkRows } from "./import-chunks";
import { readWorkbook } from "./importer";
import { audit } from "./records";
import { normaliseAlias } from "./survey-parser";

type Tx = Prisma.TransactionClient;

/** Exact columns of the mapping template staff fill in. */
export const mappingTemplateColumns = [
  "Survey name / initials (as in survey)",
  "Member ID",
  "Date of birth (DD/MM/YYYY) - optional",
  "Notes (optional)",
] as const;
const mappingTemplateExamples: (string | null)[][] = [
  ["ABC", "CTH-XXXXXXXXXXXX", "01/01/1950", "Example only - delete this row"],
  ["XYZ", "CTH-XXXXXXXXXXXX", null, "Example only - delete this row"],
];
const mappingTemplateHowTo: (string | null)[][] = [
  ["Survey name mapping - how to use", null],
  [null, null],
  [
    "1. One row per spelling",
    "Use the name / initials exactly as they appear in the survey CSV, e.g. the 'Initials of full name' column. Different spellings and nicknames get their own rows, even if they point to the same Member ID.",
  ],
  [
    "2. Member ID",
    "Copy the Member ID exactly from the Members sheet (starts with CTH-). Rows with an unknown Member ID will be flagged, not saved.",
  ],
  [
    "3. Date of birth (optional)",
    "Add it when you have it. If it does not match the member record, that row goes to manual review instead of auto-linking to the wrong person.",
  ],
  [
    "4. Duplicates",
    "The same survey spelling must not point to two different Member IDs. That will be flagged before anything saves.",
  ],
  [
    "5. Delete the example rows",
    "The two grey example rows are format examples only. Delete them before uploading.",
  ],
  [
    "6. What happens next",
    "Upload this sheet in Surveys & Outcomes. Matching survey rows will link automatically on the next import. Spellings with no mapping still go to Needs Review, where staff pick the member - and saving that as an alias means it auto-links next time.",
  ],
  [null, null],
  [
    "Columns",
    "A: Survey name / initials  |  B: Member ID  |  C: Date of birth (optional)  |  D: Notes (optional)",
  ],
];
/** Builds the downloadable mapping template with the exact columns above. */
export async function buildMappingTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Mapping");
  sheet.addRow([...mappingTemplateColumns]);
  for (const row of mappingTemplateExamples) sheet.addRow(row);
  const howTo = wb.addWorksheet("How to use");
  for (const row of mappingTemplateHowTo) howTo.addRow(row);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export type MappingRowStatus =
  | "new"
  | "already"
  | "conflict"
  | "unknown"
  | "invalid";
export type ParsedMappingRow = {
  rowNumber: number;
  name: string;
  normalized: string;
  memberId: string;
  /** YYYY-MM-DD, or "" when the sheet has no birth date. */
  dob: string;
  dobInvalid: boolean;
};
export type MappingSheet = {
  headers: string[];
  columns: { name: string; memberId: string; dob: string | null };
  rows: ParsedMappingRow[];
};
const namePattern = /name|initial/i;
const memberIdPattern = /member\s*id|memberid/i;
const dobPattern = /dob|date of birth|birth/i;
/** Detects the mapping columns by header and parses every non-blank row. */
export function parseMappingSheet(
  headers: string[],
  rawRows: Record<string, string | number>[],
  rowNumbers: number[],
  date1904 = false,
): MappingSheet {
  const nameCol = headers.find((h) => namePattern.test(h));
  const memberIdCol = headers.find((h) => memberIdPattern.test(h));
  const dobCol = headers.find((h) => dobPattern.test(h));
  if (!nameCol || !memberIdCol)
    throw new Error(
      `Could not find the survey name and Member ID columns. Found headers: ${headers.filter(Boolean).join(", ") || "none"}.`,
    );
  const rows = rawRows.map((raw, i) => {
    const dobRaw = dobCol ? raw[dobCol] : undefined;
    const dobText =
      dobRaw === undefined || dobRaw === null
        ? ""
        : String(dobRaw).trim();
    const dob = dobText ? parseDate(dobRaw, date1904) : "";
    return {
      rowNumber: rowNumbers[i] ?? i + 2,
      name: clean(raw[nameCol]),
      normalized: normaliseAlias(clean(raw[nameCol])),
      memberId: clean(raw[memberIdCol]),
      dob,
      dobInvalid: Boolean(dobText && !dob),
    };
  });
  return {
    headers,
    columns: { name: nameCol, memberId: memberIdCol, dob: dobCol ?? null },
    rows,
  };
}
export type MappingMember = {
  id: string;
  memberId: string;
  centre: string;
  status: string;
  dob: Date | null;
  deletedAt: Date | null;
};
export type MappingAlias = { personId: string; memberId: string };
export type ClassifiedMappingRow = ParsedMappingRow & {
  status: MappingRowStatus;
  reason: string;
  /** The member record's birth date (YYYY-MM-DD), for conflict context. */
  memberDob: string;
};
export function mappingSummary(rows: { status: MappingRowStatus }[]) {
  return {
    total: rows.length,
    new: rows.filter((r) => r.status === "new").length,
    already: rows.filter((r) => r.status === "already").length,
    conflict: rows.filter((r) => r.status === "conflict").length,
    unknown: rows.filter((r) => r.status === "unknown").length,
    invalid: rows.filter((r) => r.status === "invalid").length,
  };
}
/**
 * Classifies parsed rows against the members and verified aliases already
 * in the system. Pure: the database lookups happen in the caller, so this
 * is unit-testable without a database.
 */
export function classifyMappingRows(
  centre: string,
  rows: ParsedMappingRow[],
  membersById: Map<string, MappingMember>,
  aliasesByNormalized: Map<string, MappingAlias[]>,
): ClassifiedMappingRow[] {
  // First row that would create a mapping for each spelling, for duplicates.
  const seen = new Map<string, { memberId: string; rowNumber: number }>();
  return rows.map((row) => {
    const base = { ...row, memberDob: "" };
    const invalid = (reason: string): ClassifiedMappingRow => ({
      ...base,
      status: "invalid",
      reason,
    });
    if (!row.normalized) return invalid("Survey name or initials are missing");
    if (!row.memberId) return invalid("Member ID is missing");
    if (row.dobInvalid) return invalid("Date of birth is not a valid date");
    const member = membersById.get(row.memberId);
    if (!member || member.centre !== centre)
      return {
        ...base,
        status: "unknown",
        reason: `Member ID not found among active members in ${centre}`,
      };
    if (member.status === "Archived")
      return { ...base, status: "unknown", reason: "Member is archived" };
    if (member.deletedAt)
      return { ...base, status: "unknown", reason: "Member record was removed" };
    const memberDob = member.dob
      ? member.dob.toISOString().slice(0, 10)
      : "";
    const withDob = { ...base, memberDob };
    if (row.dob && memberDob && row.dob !== memberDob)
      return {
        ...withDob,
        status: "conflict",
        reason: `Birth date differs from the member record (member: ${memberDob}, sheet: ${row.dob})`,
      };
    const existing = aliasesByNormalized.get(row.normalized) ?? [];
    const other = existing.find((a) => a.personId !== member.id);
    if (other)
      return {
        ...withDob,
        status: "conflict",
        reason: `These initials are already mapped to another member (${other.memberId})`,
      };
    if (existing.some((a) => a.personId === member.id))
      return {
        ...withDob,
        status: "already",
        reason: "Verified mapping already saved for this member",
      };
    const first = seen.get(row.normalized);
    if (first && first.memberId !== row.memberId)
      return {
        ...withDob,
        status: "conflict",
        reason: `Another row in this sheet maps these initials to a different member (${first.memberId})`,
      };
    if (first)
      return {
        ...withDob,
        status: "already",
        reason: `Duplicate of row ${first.rowNumber} in this sheet`,
      };
    seen.set(row.normalized, {
      memberId: row.memberId,
      rowNumber: row.rowNumber,
    });
    return { ...withDob, status: "new", reason: "" };
  });
}
async function classifyAgainstDb(
  tx: Tx,
  centre: string,
  rows: ParsedMappingRow[],
): Promise<ClassifiedMappingRow[]> {
  const memberIds = [...new Set(rows.map((r) => r.memberId).filter(Boolean))];
  const normalized = [...new Set(rows.map((r) => r.normalized).filter(Boolean))];
  const [members, aliases] = await Promise.all([
    memberIds.length
      ? tx.person.findMany({
          where: { memberId: { in: memberIds }, kind: "Member" },
          select: {
            id: true,
            memberId: true,
            centre: true,
            status: true,
            dob: true,
            deletedAt: true,
          },
        })
      : [],
    normalized.length
      ? tx.personAlias.findMany({
          where: {
            verified: true,
            normalized: { in: normalized },
            person: { kind: "Member", centre },
          },
          select: {
            personId: true,
            normalized: true,
            person: { select: { memberId: true } },
          },
        })
      : [],
  ]);
  const membersById = new Map<string, MappingMember>();
  for (const m of members)
    if (m.memberId)
      membersById.set(m.memberId, { ...m, memberId: m.memberId });
  const aliasesByNormalized = new Map<string, MappingAlias[]>();
  for (const a of aliases) {
    if (!a.person.memberId) continue;
    const list = aliasesByNormalized.get(a.normalized) ?? [];
    list.push({ personId: a.personId, memberId: a.person.memberId });
    aliasesByNormalized.set(a.normalized, list);
  }
  return classifyMappingRows(centre, rows, membersById, aliasesByNormalized);
}
export const surveyMappingInput = z.object({
  centre: z.string().trim().min(1).max(200),
  filename: z.string().min(1).max(240),
  content: z.string().min(1).max(8 * 1024 * 1024),
});
/** Preview only: parses and validates a mapping sheet without writing. */
export async function previewSurveyMappings(
  u: AccessUser,
  input: unknown,
  tx: Tx = db,
) {
  const body = surveyMappingInput.parse(input);
  if (!can(u.role, "write"))
    throw new Error("Your role does not permit this action.");
  if (!centreAllowed(u, body.centre))
    throw new Error("Your centre permissions do not permit this record.");
  const book = await readWorkbook(Buffer.from(body.content, "base64"));
  const sheet = parseMappingSheet(
    book.headers,
    book.rawRows,
    book.rowNumbers,
    book.date1904,
  );
  const rows = await classifyAgainstDb(tx, body.centre, sheet.rows);
  return {
    centre: body.centre,
    filename: body.filename,
    columns: sheet.columns,
    rows,
    summary: mappingSummary(rows),
  };
}
/**
 * Saves only the rows a fresh preview classifies as new, in 25-row
 * transactions so a large sheet cannot hit the serverless timeout the
 * way one giant transaction did for the member import. A failed batch
 * keeps the batches already saved and reports how far it got.
 */
export async function confirmSurveyMappings(u: AccessUser, input: unknown) {
  const preview = await previewSurveyMappings(u, input, db);
  const actor = await db.user.findUnique({ where: { id: u.id } });
  if (!actor?.active || !can(actor.role, "write"))
    throw new Error("Your role does not permit this action.");
  const toSave = preview.rows.filter((r) => r.status === "new");
  const memberIds = [...new Set(toSave.map((r) => r.memberId))];
  const members = memberIds.length
    ? await db.person.findMany({
        where: { memberId: { in: memberIds }, kind: "Member" },
        select: { id: true, memberId: true },
      })
    : [];
  const personByMemberId = new Map(
    members.map((m) => [m.memberId!, m.id]),
  );
  let saved = 0;
  let error: string | null = null;
  for (const chunk of chunkRows(toSave)) {
    try {
      await db.$transaction(
        async (tx) => {
          for (const row of chunk) {
            const personId = personByMemberId.get(row.memberId);
            if (!personId) continue;
            await tx.personAlias.upsert({
              where: {
                personId_normalized: {
                  personId,
                  normalized: row.normalized,
                },
              },
              create: {
                personId,
                text: row.name,
                normalized: row.normalized,
                verified: true,
                verifiedBy: u.id,
                source: "Mapping sheet",
              },
              update: {
                verified: true,
                verifiedBy: u.id,
                verifiedAt: new Date(),
              },
            });
          }
        },
        { timeout: 30000 },
      );
      saved += chunk.length;
    } catch (e) {
      error = e instanceof Error ? e.message : "Saving mappings failed";
      break;
    }
  }
  await db.$transaction(async (tx) => {
    await audit(tx, u.id, "Survey name mappings uploaded", "SurveyNameMapping", preview.centre, null, {
      filename: preview.filename,
      ...preview.summary,
      saved,
      error,
    });
  });
  return {
    filename: preview.filename,
    centre: preview.centre,
    saved,
    error,
    summary: preview.summary,
  };
}
/** How many verified name mappings the user can see, optionally per centre. */
export async function mappingStats(u: AccessUser, centre: string) {
  const personWhere: Prisma.PersonWhereInput = {
    AND: [personScope(u), ...(centre ? [{ centre }] : [])],
  };
  return {
    centre,
    verified: await db.personAlias.count({
      where: { verified: true, person: personWhere },
    }),
  };
}
export type AutoLinkMatch = { personId: string; memberId: string };
/**
 * Finds the survey rows that may link automatically: the row's initials
 * match a verified alias for exactly one member in the centre, and the
 * birth dates agree or are missing on either side. Anything else —
 * no alias, an alias shared by two members, or a birth-date disagreement
 * — stays for manual review. dobMismatch lists the rows held back only
 * because the birth dates disagree.
 */
export async function findAutoLinkMatches(
  tx: Tx,
  centre: string,
  rows: { rowNumber: number; cleanedName?: string; dob?: string | null }[],
): Promise<{ linked: Map<number, AutoLinkMatch>; dobMismatch: Set<number> }> {
  const linked = new Map<number, AutoLinkMatch>();
  const dobMismatch = new Set<number>();
  const normalized = [
    ...new Set(
      rows.map((r) => normaliseAlias(r.cleanedName ?? "")).filter(Boolean),
    ),
  ];
  if (!normalized.length) return { linked, dobMismatch };
  const aliases = await tx.personAlias.findMany({
    where: {
      verified: true,
      normalized: { in: normalized },
      person: {
        kind: "Member",
        centre,
        memberId: { not: null },
        status: { not: "Archived" },
        deletedAt: null,
      },
    },
    select: {
      normalized: true,
      person: { select: { id: true, memberId: true, dob: true } },
    },
  });
  const byNormalized = new Map<
    string,
    { id: string; memberId: string; dob: Date | null }[]
  >();
  for (const a of aliases) {
    if (!a.person.memberId) continue;
    const list = byNormalized.get(a.normalized) ?? [];
    list.push({
      id: a.person.id,
      memberId: a.person.memberId,
      dob: a.person.dob,
    });
    byNormalized.set(a.normalized, list);
  }
  for (const r of rows) {
    const alias = normaliseAlias(r.cleanedName ?? "");
    if (!alias) continue;
    const people = byNormalized.get(alias) ?? [];
    const unique = [...new Map(people.map((p) => [p.id, p])).values()];
    if (unique.length !== 1) continue;
    const [p] = unique;
    const memberDob = p.dob ? p.dob.toISOString().slice(0, 10) : "";
    if (r.dob && memberDob && r.dob !== memberDob) {
      dobMismatch.add(r.rowNumber);
      continue;
    }
    linked.set(r.rowNumber, { personId: p.id, memberId: p.memberId });
  }
  return { linked, dobMismatch };
}
