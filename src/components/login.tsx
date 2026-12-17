"use client";
import { useState } from "react";
import { request } from "./common";
import { ResetPasswordForm } from "./password-recovery";
export default function Login({
  setup,
  setupRequiresToken = false,
  hosted = false,
  desktop = false,
  onDone,
}: {
  setup: boolean;
  setupRequiresToken?: boolean;
  hosted?: boolean;
  desktop?: boolean;
  onDone: () => Promise<void>;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [recover, setRecover] = useState(false);
  const [passwordReset, setPasswordReset] = useState(false);
  if (desktop && !setup && recover)
    return (
      <main className="login">
        <div className="login-brand">P3H</div>
        <h1>Reset your password</h1>
        <ResetPasswordForm
          onCancel={() => setRecover(false)}
          onReset={() => { setPasswordReset(true); setRecover(false); }}
        />
      </main>
    );
  return (
    <main className="login">
      <div className="login-brand">P3H</div>
      <h1>{setup ? "Set up your workspace" : "Welcome back"}</h1>
      {passwordReset && <p role="status">Password reset. Sign in with your new password, then create a fresh recovery code in Settings.</p>}
      <p>
        {setup
          ? "Create the first administrator account."
          : "Sign in to the internal case-management system."}
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          const fd = new FormData(e.currentTarget);
          try {
            await request("/api/auth", {
              action: setup ? "setup" : "login",
              ...(setup
                ? { username: fd.get("username") }
                : { identifier: fd.get("identifier") }),
              password: fd.get("password"),
              name: fd.get("name") ?? "",
              setupToken: fd.get("setupToken") ?? "",
            });
            await onDone();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Sign-in failed");
          } finally {
            setBusy(false);
          }
        }}
      >
        {setup && (
          <label>
            Your name
            <input name="name" required autoComplete="name" />
          </label>
        )}
        {setup && setupRequiresToken && (
          <label>
            Setup token
            <input
              name="setupToken"
              type="password"
              required
              autoComplete="off"
            />
          </label>
        )}
        <label>
          {setup ? "Username" : "Email or username"}
          <input
            name={setup ? "username" : "identifier"}
            required
            autoComplete="username"
            aria-describedby={!setup ? "identifier-help" : undefined}
          />
        </label>
        {!setup && (
          <small id="identifier-help">
            Use the email address on your staff account, or your username.
          </small>
        )}
        <label>
          Password
          <input
            name="password"
            type="password"
            required
            minLength={setup ? 12 : undefined}
            autoComplete={setup ? "new-password" : "current-password"}
            aria-describedby={!setup ? "password-help" : undefined}
          />
        </label>
        {setup && <small>Use at least 12 characters.</small>}
        {!setup && (
          <small id="password-help">
            Use your account password. The setup token is only for creating the
            first administrator.
          </small>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy}>
          {busy ? "Please wait…" : setup ? "Create administrator" : "Sign in"}
        </button>
      </form>
      {desktop && !setup && (
        <button type="button" className="secondary" disabled={busy}
          onClick={() => { setError(""); setPasswordReset(false); setRecover(true); }}>
          Forgot password?
        </button>
      )}
      <p className="muted">
        {desktop ? "Local Edition" : hosted ? "Hosted staff workspace" : "Local staff workspace"}
      </p>
    </main>
  );
}
