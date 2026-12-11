export function backupFiles(databasePath: string): Promise<string[]>;
export function createBackup(
  databasePath: string,
  reason: string,
): Promise<string>;
export function exists(file: string): Promise<boolean>;
export function inspectDatabase(file: string): Set<string>;
export function selectedBackup(
  databasePath: string,
  name: string,
): Promise<string>;
export function storagePaths(databasePath: string): {
  backups: string;
  pending: string;
};
export function verifiedCopy(
  source: string,
  destination: string,
): Promise<void>;
