"use client";
import { useEffect, useState } from "react";
import { request } from "./common";

export function useWorkspacePreference<T>(scope: string) {
  const [value, setValue] = useState<T | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    request(`/api/workspace-preferences?scope=${scope}`)
      .then((result) => {
        if (active) setValue(result.value);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [scope]);
  async function save(next: T | null) {
    setBusy(true);
    setError("");
    try {
      await request("/api/workspace-preferences", { scope, value: next });
      setValue(next);
      return true;
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not save your settings.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { value, busy, error, save };
}

type SavedView = { name: string; filters: Record<string, string> };
export function ImportDraftControls({
  exists,
  busy,
  error,
  canSave,
  onSave,
  onResume,
  onDiscard,
}: {
  exists: boolean;
  busy: boolean;
  error: string;
  canSave: boolean;
  onSave: () => void;
  onResume: () => void;
  onDiscard: () => void;
}) {
  return (
    <div className="actions">
      {canSave && (
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={onSave}
        >
          {exists ? "Replace saved draft" : "Save review draft"}
        </button>
      )}
      {exists && (
        <>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={onResume}
          >
            Resume saved draft
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={onDiscard}
          >
            Discard saved draft
          </button>
        </>
      )}
      {exists && (
        <small role="status">A private draft is saved for your account.</small>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

export function SavedViews({
  scope,
  filters,
  apply,
}: {
  scope: string;
  filters: Record<string, string>;
  apply: (filters: Record<string, string>) => void;
}) {
  const { value, busy, error, save } =
    useWorkspacePreference<SavedView[]>(scope);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState("");
  const views = value ?? [];
  return (
    <details className="panel saved-views">
      <summary>Saved views</summary>
      <div className="actions">
        <label>
          Saved view
          <select
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">Choose a view</option>
            {views.map((view) => (
              <option key={view.name}>{view.name}</option>
            ))}
          </select>
        </label>
        <button
          className="secondary"
          disabled={!selected || busy}
          onClick={() => {
            const view = views.find((item) => item.name === selected);
            if (view) apply({ ...view.filters, page: "1" });
          }}
        >
          Apply view
        </button>
        <button
          className="secondary"
          disabled={!selected || busy}
          onClick={async () => {
            if (await save(views.filter((view) => view.name !== selected)))
              setSelected("");
          }}
        >
          Remove saved view
        </button>
      </div>
      <form
        className="actions"
        onSubmit={async (e) => {
          e.preventDefault();
          const viewName = name.trim();
          if (!viewName || busy) return;
          const current = Object.fromEntries(
            Object.entries(filters).filter(([key]) => key !== "page"),
          );
          if (
            await save([
              ...views.filter((view) => view.name !== viewName),
              { name: viewName, filters: current },
            ])
          ) {
            setSelected(viewName);
            setName("");
          }
        }}
      >
        <label>
          View name
          <input
            value={name}
            maxLength={60}
            required
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button disabled={busy || !name.trim()}>Save current view</button>
      </form>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </details>
  );
}
