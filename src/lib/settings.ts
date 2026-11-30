import { db } from "./db";
import { hashPassword } from "./auth";
export const DEFAULT_PASSWORD_KEY = "defaultPasswordHash";
// The one default password the Admin sets for new staff accounts, stored
// as a scrypt hash — never plaintext, and never returned to the client.
export async function getDefaultPasswordHash(): Promise<string | null> {
  const row = await db.appSetting.findUnique({
    where: { key: DEFAULT_PASSWORD_KEY },
  });
  return row?.value ?? null;
}
export async function isDefaultPasswordSet(): Promise<boolean> {
  return (await getDefaultPasswordHash()) !== null;
}
export async function setDefaultPassword(password: string): Promise<void> {
  if (password.length < 12)
    throw new Error(
      "Use at least 12 characters for the default password.",
    );
  const value = hashPassword(password);
  await db.appSetting.upsert({
    where: { key: DEFAULT_PASSWORD_KEY },
    create: { key: DEFAULT_PASSWORD_KEY, value },
    update: { value },
  });
}
