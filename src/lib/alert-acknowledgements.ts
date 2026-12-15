import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireAlertAccess, type AccessUser } from "./access";
import { audit } from "./records";

const prefix = (userId: string) => `alertAcknowledgement:${userId}:`;
const acknowledgementSchema = z.object({
  dueDate: z.iso.datetime(),
  at: z.iso.datetime(),
  note: z.string(),
});

function readAcknowledgement(value: string) {
  try {
    return acknowledgementSchema.parse(JSON.parse(value));
  } catch {
    return null;
  }
}

export async function alertAcknowledgements(
  db: Prisma.TransactionClient,
  userId: string,
) {
  const keyPrefix = prefix(userId);
  const settings = await db.appSetting.findMany({
    where: { key: { startsWith: keyPrefix } },
  });
  const acknowledgements = new Map<
    string,
    z.infer<typeof acknowledgementSchema>
  >();
  for (const { key, value } of settings) {
    const saved = readAcknowledgement(value);
    if (saved) acknowledgements.set(key.slice(keyPrefix.length), saved);
  }
  return (alert: { id: string; dueDate: Date }) => {
    const saved = acknowledgements.get(alert.id);
    return saved?.dueDate === alert.dueDate.toISOString() ? saved : null;
  };
}

export async function updateAlertAcknowledgement(
  tx: Prisma.TransactionClient,
  user: AccessUser,
  id: string,
  data: unknown,
) {
  const input = z
    .object({
      acknowledged: z.boolean(),
      dueDate: z.iso.datetime(),
      note: z.string().trim().max(2000).default(""),
    })
    .parse(data);
  const alert = await requireAlertAccess(tx, user, id);
  const dueDate = alert.dueDate.toISOString();
  if (dueDate !== input.dueDate)
    throw new Error("The alert date changed. Refresh Alerts and try again.");
  const key = prefix(user.id) + alert.id;
  if (!input.acknowledged) {
    const removed = await tx.appSetting.deleteMany({ where: { key } });
    if (removed.count)
      await audit(
        tx,
        user.id,
        "Alert acknowledgement removed",
        "Alert",
        id,
        null,
        { dueDate },
      );
    return;
  }
  if (alert.status !== "Pending")
    throw new Error("Only pending alerts can be acknowledged.");
  const previous = await tx.appSetting.findUnique({ where: { key } });
  if (previous && readAcknowledgement(previous.value)?.dueDate === dueDate)
    return;
  const acknowledgement = {
    dueDate,
    at: new Date().toISOString(),
    note: input.note,
  };
  const value = JSON.stringify(acknowledgement);
  await tx.appSetting.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
  await audit(
    tx,
    user.id,
    "Alert acknowledged",
    "Alert",
    id,
    null,
    acknowledgement,
  );
}
