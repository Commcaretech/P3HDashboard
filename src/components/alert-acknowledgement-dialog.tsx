"use client";

import { useState } from "react";
import type { Alert } from "@/lib/types";
import { Modal } from "./ui";

export default function AlertAcknowledgementDialog({
  alert,
  action,
  onClose,
}: {
  alert: Alert;
  action: (
    name: string,
    data: Record<string, unknown>,
    id: string,
  ) => Promise<void>;
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const showAgain = Boolean(alert.acknowledgement);
  const label = showAgain ? "Show again" : "Acknowledge alert";
  return (
    <Modal
      title={label}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <p>
        <strong>{alert.title}</strong>
      </p>
      <p>
        {showAgain
          ? "This removes your acknowledgement. If the alert is still pending, it will return to your active list."
          : "This hides the alert from your active list. It stays visible to other staff, and any follow-up stays open."}
      </p>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          try {
            await action(
              "alertAcknowledgement",
              {
                acknowledged: !showAgain,
                dueDate: alert.dueDate,
                note,
              },
              alert.id,
            );
            onClose();
          } catch (err) {
            setError(
              err instanceof Error
                ? err.message
                : "Could not save your acknowledgement.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        {!showAgain && (
          <label>
            Note (optional)
            <textarea
              value={note}
              maxLength={2000}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="actions">
          <button disabled={busy}>{busy ? "Saving..." : label}</button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}
