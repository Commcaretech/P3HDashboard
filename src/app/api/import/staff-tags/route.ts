import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { centreAllowed, unrestricted } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { checkOrigin, errorResponse } from "@/lib/http";
import { audit } from "@/lib/records";
import {
  assignableStaff,
  normalizeStaffTag,
  staffTagContext,
  staffTagDefinition,
  staffTagKey,
} from "@/lib/staff-tags";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser("write");
    const { staff, mappings } = await staffTagContext(db, user);
    const records = await db.person.findMany({
      distinct: ["centre"],
      where: {
        deletedAt: null,
        ...(unrestricted(user)
          ? {}
          : { centre: { in: user.allowedCentres.map((c) => c.centre) } }),
      },
      select: { centre: true },
    });
    const centres = [
      ...new Set(
        [
          ...records.map((record) => record.centre),
          ...mappings.map((mapping) => mapping.centre),
          ...user.allowedCentres.map((entry) => entry.centre),
          ...staff.flatMap((person) =>
            person.allowedCentres
              .filter((entry) => centreAllowed(user, entry.centre))
              .map((entry) => entry.centre),
          ),
        ].filter(Boolean),
      ),
    ].sort();
    return NextResponse.json(
      {
        centres,
        mappings,
        staff: staff
          .filter(
            (person) =>
              unrestricted(user) ||
              user.allowedCentres.some(({ centre }) =>
                centreAllowed(person, centre),
              ),
          )
          .map((person) => ({
            id: person.id,
            name: person.name,
            allCentres: unrestricted(person),
            centres: person.allowedCentres
              .filter(({ centre }) => centreAllowed(user, centre))
              .map(({ centre }) => centre),
          })),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const user = await requireUser("write");
    const body = z
      .discriminatedUnion("action", [
        staffTagDefinition.extend({
          action: z.literal("save"),
          staffId: z.string().min(1).max(100),
        }),
        staffTagDefinition.extend({ action: z.literal("remove") }),
        z.object({
          action: z.literal("preview"),
          rows: z
            .array(
              z.object({
                rowNumber: z.number().int().min(2),
                centre: z.string().max(200),
                tags: z.string().max(20000),
              }),
            )
            .max(10000),
        }),
      ])
      .parse(await req.json());
    if (body.action === "preview") {
      const assignments = await staffTagContext(db, user);
      return NextResponse.json({
        rows: body.rows.map((row) => ({
          rowNumber: row.rowNumber,
          staffTag: assignments.resolve(row.centre, row.tags),
        })),
      });
    }
    if (!centreAllowed(user, body.centre))
      throw new Error("Your centre permissions do not permit this record.");
    const key = staffTagKey(body.centre, body.tag);
    await db.$transaction(
      async (tx) => {
        const previous = await tx.appSetting.findUnique({ where: { key } });
        const staffId = body.action === "save" ? body.staffId : null;
        if (staffId) {
          const staff = await tx.user.findFirst({
            where: { id: staffId, ...assignableStaff },
            include: { allowedCentres: true },
          });
          if (!staff || !centreAllowed(staff, body.centre))
            throw new Error(
              "Choose an active staff account with access to this centre.",
            );
          await tx.appSetting.upsert({
            where: { key },
            create: { key, value: staffId },
            update: { value: staffId },
          });
        } else {
          await tx.appSetting.deleteMany({ where: { key } });
        }
        await audit(
          tx,
          user.id,
          staffId ? "Staff tag mapped" : "Staff tag mapping removed",
          "AppSetting",
          key,
          previous ? { staffId: previous.value } : null,
          { centre: body.centre, tag: normalizeStaffTag(body.tag), staffId },
        );
      },
      { isolationLevel: "Serializable" },
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
