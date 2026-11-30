"use client";
import { useState } from "react";
import { request } from "./common";
export default function ChangePasswordForm({
  onDone,
}: {
  onDone: () => Promise<void>;
}) {
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        setNotice("");
        const fd = new FormData(e.currentTarget);
        const newPassword = String(fd.get("newPassword") ?? "");
        if (newPassword !== String(fd.get("confirmPassword") ?? "")) {
          setError("New passwords do not match.");
          setBusy(false);
          return;
        }
        try {
          await request("/api/auth", {
            action: "changePassword",
            currentPassword: fd.get("currentPassword"),
            newPassword,
            confirmPassword: fd.get("confirmPassword"),
          });
          setNotice("Password changed.");
          await onDone();
        } catch (e) {
          setError(e instanceof Error ? e.message : "Password change failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Current password
        <input
          name="currentPassword"
          type="password"
          required
          autoComplete="current-password"
        />
      </label>
      <label>
        New password
        <input
          name="newPassword"
          type="password"
          minLength={12}
          required
          autoComplete="new-password"
        />
      </label>
      <label>
        Confirm new password
        <input
          name="confirmPassword"
          type="password"
          minLength={12}
          required
          autoComplete="new-password"
        />
      </label>
      <small>
        At least 12 characters. Changing your password signs you out on your
        other devices, but not in this browser.
      </small>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <button disabled={busy}>
        {busy ? "Please wait…" : "Change password"}
      </button>
    </form>
  );
}
