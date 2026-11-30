"use client";
import { useEffect, useState } from "react";
import { request } from "./common";
export default function DefaultPasswordSettings() {
  const [isSet, setIsSet] = useState<boolean | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    request("/api/settings")
      .then((d) => setIsSet(Boolean(d.defaultPasswordSet)))
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Unable to load"),
      );
  }, []);
  return (
    <section className="panel">
      <h2>Default password for new staff accounts</h2>
      <p>
        {isSet === null
          ? "Loading…"
          : isSet
            ? "A default password is set. New staff accounts created without an initial password start with it and must choose their own password on first sign-in."
            : "No default password is set yet. Add staff accounts with an initial password, or set a default here first."}
      </p>
      <p>
        The default password is shared by every new account until each person
        changes it, so choose a strong one and change it here whenever staff
        turn over.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          setNotice("");
          const fd = new FormData(e.currentTarget);
          try {
            const r = await request("/api/settings", {
              password: fd.get("password"),
            });
            setIsSet(Boolean(r.defaultPasswordSet));
            setNotice("Default password saved.");
            e.currentTarget.reset();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Unable to save");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Default password
          <input
            name="password"
            type="password"
            minLength={12}
            required
            autoComplete="new-password"
          />
        </label>
        <small>
          At least 12 characters. The password itself is never shown again
          after saving.
        </small>
        <button disabled={busy}>
          {busy ? "Please wait…" : "Save default password"}
        </button>
      </form>
    </section>
  );
}
