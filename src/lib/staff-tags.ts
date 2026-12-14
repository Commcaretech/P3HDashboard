import type { Prisma } from "@prisma/client";
import { centreAllowed, type AccessUser } from "./access";
import { z } from "zod";

const prefix = "memberStaffTag:";
export const normalizeStaffTag = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/g, " ").toUpperCase();
export const staffTagTokens = (value: string) => [
  ...new Set(
    value
      .split(/[,;\n|]+/)
      .map(normalizeStaffTag)
      .filter(Boolean),
  ),
];
export const staffTagDefinition = z.object({
  centre: z.string().trim().min(1).max(200),
  tag: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine((tag) => !/[,;\r\n|]/.test(tag), "Enter one complete tag."),
});
const keyFor = (centre: string, tag: string) =>
  prefix + JSON.stringify([centre, normalizeStaffTag(tag)]);
export const staffTagKey = keyFor;
export const assignableStaff = {
  active: true,
  role: { in: ["Admin", "Manager", "Staff"] },
};

export type StaffTagMatch = { id: string; name: string } | null;
export type StaffTagPreview = { match: StaffTagMatch; issue: string };

export async function staffTagContext(
  tx: Prisma.TransactionClient,
  user: AccessUser,
) {
  const [settings, staff] = await Promise.all([
    tx.appSetting.findMany({ where: { key: { startsWith: prefix } } }),
    tx.user.findMany({
      where: assignableStaff,
      select: {
        id: true,
        name: true,
        role: true,
        allCentres: true,
        allowedCentres: { select: { centre: true } },
      },
      orderBy: { name: "asc" },
    }),
  ]);
  const mappings = settings.flatMap(({ key, value }) => {
    const parsed = z
      .tuple([z.string(), z.string()])
      .safeParse(JSON.parse(key.slice(prefix.length)));
    if (!parsed.success || !centreAllowed(user, parsed.data[0])) return [];
    const [centre, tag] = parsed.data;
    return [{ centre, tag, staffId: value }];
  });
  const byTag = new Map(
    mappings.map(({ centre, tag, staffId }) => [keyFor(centre, tag), staffId]),
  );
  const byId = new Map(staff.map((person) => [person.id, person]));
  return {
    mappings: mappings.map((mapping) => ({
      ...mapping,
      staffName: byId.get(mapping.staffId)?.name ?? "Unavailable staff account",
    })),
    staff,
    resolve(centre: string, tags: string): StaffTagPreview {
      const result = (match: StaffTagMatch, issue = "") => ({ match, issue });
      if (!centre.trim() || !centreAllowed(user, centre)) return result(null);
      const ids = new Set(
        staffTagTokens(tags)
          .map((tag) => byTag.get(keyFor(centre.trim(), tag)))
          .filter(Boolean),
      );
      if (ids.size > 1)
        return result(
          null,
          "Staff tags point to different people. Review the mappings.",
        );
      const [id] = ids;
      if (!id) return result(null);
      const person = byId.get(id);
      if (!person || !centreAllowed(person, centre))
        return result(
          null,
          "The mapped staff account is inactive or cannot access this centre.",
        );
      return result({ id: person.id, name: person.name });
    },
  };
}
