"use client";

import { useState } from "react";
import { request } from "./common";

export function RecoveryCodeSettings() {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <section className="panel" aria-label="Password recovery">
      <h2>Password recovery</h2>
      <p>
        Create a one-time code you can use to reset your password offline. Save
        it somewhere you can access while signed out. Creating a code replaces
        the previous one.
      </p>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          setBusy(true);
          setError("");
          try {
            const result = await request("/api/auth/recovery", {
              action: "generate",
              currentPassword: data.get("currentPassword"),
            });
            form.reset();
            setCode(result.code);
          } catch (e) {
            setError(
              e instanceof Error
                ? e.message
                : "Could not create a recovery code.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Current password for recovery
          <input
            name="currentPassword"
            type="password"
            required
            maxLength={128}
            autoComplete="current-password"
          />
        </label>
        <button disabled={busy}>
          {busy ? "Creating code..." : "Create recovery code"}
        </button>
      </form>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {code && (
        <div>
          <label>
            One-time recovery code
            <input
              readOnly
              value={code}
              onFocus={(event) => event.target.select()}
            />
          </label>
          <button
            type="button"
            className="secondary"
            onClick={() => setCode("")}
          >
            I’ve saved my code
          </button>
        </div>
      )}
    </section>
  );
}

export function ResetPasswordForm({
  onCancel,
  onReset,
}: {
  onCancel: () => void;
  onReset: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        setBusy(true);
        setError("");
        try {
          await request("/api/auth/recovery", {
            action: "reset",
            identifier: data.get("identifier"),
            code: data.get("code"),
            newPassword: data.get("newPassword"),
            confirmPassword: data.get("confirmPassword"),
          });
          onReset();
        } catch (e) {
          setError(
            e instanceof Error ? e.message : "Could not reset your password.",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>
        Use the recovery code you saved in Settings. If you don’t have one, ask
        another administrator in this P3H workspace to reset your password.
      </p>
      <label>
        Email or username
        <input
          name="identifier"
          required
          maxLength={200}
          autoComplete="username"
        />
      </label>
      <label>
        Recovery code
        <input
          name="code"
          type="password"
          required
          maxLength={80}
          autoComplete="off"
        />
      </label>
      <label>
        New password
        <input
          name="newPassword"
          type="password"
          required
          minLength={12}
          maxLength={128}
          autoComplete="new-password"
        />
      </label>
      <label>
        Confirm new password
        <input
          name="confirmPassword"
          type="password"
          required
          minLength={12}
          maxLength={128}
          autoComplete="new-password"
        />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        <button disabled={busy}>
          {busy ? "Resetting..." : "Reset password"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Back to sign in
        </button>
      </div>
    </form>
  );
}
