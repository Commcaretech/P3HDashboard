"use client";

import { useEffect, useState } from "react";
import { request } from "./common";

type LocalData = {
  database: string;
  version: string;
  backupFolder: string;
  lastBackup: string | null;
  files: string[];
  restorePending: boolean;
};

export default function LocalDataSettings() {
  const [data, setData] = useState<LocalData | null>(null);
  const [file, setFile] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    request("/api/local-data")
      .then(setData)
      .catch(() => {
        setError("Could not load local data status.");
      });
  }, []);

  async function run(action: "create" | "verify" | "restore" | "cancel") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setData(
        await request("/api/local-data", {
          action,
          filename: file,
          confirmation,
        }),
      );
      setConfirmation("");
      setNotice(
        {
          create: "Verified backup created.",
          verify: "The selected backup passed the SQLite integrity check.",
          restore:
            "Restore scheduled. Close and reopen P3H Dashboard to apply it.",
          cancel: "Scheduled restore cancelled.",
        }[action],
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "The backup operation could not finish.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="local-data-heading">
      <h2 id="local-data-heading">Local Data Management</h2>
      {data && (
        <>
          <dl>
            <dt>Local database</dt>
            <dd>{data.database}</dd>
            <dt>Application version</dt>
            <dd>{data.version}</dd>
            <dt>Last successful backup</dt>
            <dd>
              {data.lastBackup
                ? new Date(data.lastBackup).toLocaleString()
                : "None yet"}
            </dd>
          </dl>
          <p>
            Backups are stored in <code>{data.backupFolder}</code>. Keep a
            verified copy on IT-approved encrypted storage.
          </p>
          <div className="page-actions">
            <button disabled={busy} onClick={() => void run("create")}>
              Create backup
            </button>
          </div>
          <label>
            Backup file
            <select
              value={file}
              onChange={(event) => {
                setFile(event.target.value);
                setConfirmation("");
              }}
            >
              <option value="">Choose a backup</option>
              {data.files.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="page-actions">
            <button
              className="secondary"
              disabled={busy || !file}
              onClick={() => void run("verify")}
            >
              Verify backup
            </button>
          </div>
          {data.restorePending ? (
            <>
              <p role="status">
                A restore is scheduled. Close and reopen the app to apply it.
              </p>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void run("cancel")}
              >
                Cancel scheduled restore
              </button>
            </>
          ) : (
            file && (
              <>
                <p>
                  Restoring replaces your working records and staff accounts
                  with the selected backup. P3H saves a verified copy of the
                  current database first. Use the staff credentials saved in the
                  backup after reopening.
                </p>
                <label>
                  Type RESTORE to confirm
                  <input
                    value={confirmation}
                    onChange={(event) => setConfirmation(event.target.value)}
                    autoComplete="off"
                  />
                </label>
                <button
                  className="secondary"
                  disabled={busy || confirmation !== "RESTORE"}
                  onClick={() => void run("restore")}
                >
                  Restore backup on next launch
                </button>
              </>
            )
          )}
          <p>
            To recover a backup from encrypted storage, copy its .db file into
            the backup folder and reopen Settings. If P3H cannot start, contact
            IT for recovery.
          </p>
        </>
      )}
      {!data && !error && <p role="status">Loading local data status…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
