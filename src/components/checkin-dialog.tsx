"use client";
import { useState } from "react";
import { today } from "@/lib/domain";
import { addDays } from "@/lib/follow-up";
import { Modal } from "./ui";
export function CheckInDialog({
  personId,
  personName,
  action,
  onClose,
  onSaved,
}: {
  personId: string;
  personName?: string;
  action: (a: string, v: Record<string, unknown>, id?: string) => Promise<void>;
  onClose: () => void;
  onSaved?: (message: string) => void;
}) {
  const [date, setDate] = useState(today()),
    [notes, setNotes] = useState(""),
    [outcome, setOutcome] = useState("Contacted"),
    [retryDate, setRetryDate] = useState(addDays(today(), 1)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <Modal
      title="Record monthly check-in"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await action(
              "recordCheckIn",
              { date, notes, outcome, retryDate },
              personId,
            );
            onSaved?.(
              outcome === "Contacted"
                ? "Check-in recorded."
                : `Contact attempt recorded. Retry on ${retryDate}.`,
            );
            onClose();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Unable to save");
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>
          {personName
            ? `Record contact with ${personName}.`
            : "Record contact with this caregiver."}{" "}
        </p>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="form-grid">
          <label>
            Check-in date
            <input
              aria-label="Check-in date"
              type="date"
              required
              max={today()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label>
            Contact outcome
            <select
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
            >
              <option>Contacted</option>
              <option>Unable to reach</option>
            </select>
          </label>
          {outcome === "Unable to reach" && (
            <label>
              Retry date
              <input
                type="date"
                required
                min={addDays(today(), 1)}
                value={retryDate}
                onChange={(e) => setRetryDate(e.target.value)}
              />
            </label>
          )}
          <label>
            Notes (optional)
            <textarea
              aria-label="Notes (optional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={12000}
            />
          </label>
        </div>
        <div className="actions">
          <button disabled={busy}>
            {busy ? "Saving..." : "Save check-in"}
          </button>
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
