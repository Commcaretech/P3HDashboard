"use client";

import { useEffect, useId, useState } from "react";
import { request } from "./common";

type Mapping = {
  centre: string;
  tag: string;
  staffId: string;
  staffName: string;
};
type Settings = {
  centres: string[];
  mappings: Mapping[];
  staff: { id: string; name: string; allCentres: boolean; centres: string[] }[];
};

export default function StaffTagSettings({
  suggestions,
  onSaved,
}: {
  suggestions?: Record<string, string[]>;
  onSaved?: () => Promise<void>;
}) {
  const id = useId();
  const [data, setData] = useState<Settings>();
  const [centre, setCentre] = useState<string | null>(null);
  const [tag, setTag] = useState("");
  const [staffId, setStaffId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const centres = [
    ...new Set([...Object.keys(suggestions ?? {}), ...(data?.centres ?? [])]),
  ].sort();
  const activeCentre = centre ?? centres[0] ?? "";
  const options =
    data?.staff.filter(
      (person) =>
        person.allCentres || person.centres.includes(activeCentre.trim()),
    ) ?? [];
  const mappings =
    data?.mappings.filter(
      (mapping) => mapping.centre === activeCentre.trim(),
    ) ?? [];

  useEffect(() => {
    let active = true;
    request("/api/import/staff-tags")
      .then((value) => {
        if (active) setData(value);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, []);

  async function change(action: "save" | "remove", value = tag) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request("/api/import/staff-tags", {
        action,
        centre: activeCentre,
        tag: value,
        staffId,
      });
      setData(await request("/api/import/staff-tags"));
      setTag("");
      setStaffId("");
      setNotice(
        action === "save"
          ? "Staff tag mapping saved."
          : "Staff tag mapping removed.",
      );
      await onSaved?.();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to update staff tag mapping.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Staff tag mappings">
      <h2>Staff tag mappings</h2>
      <p>
        Choose a centre, enter an Excel tag, and select the staff member it
        identifies. Saved mappings are used in future imports for that centre.
      </p>
      <fieldset disabled={busy || !data} className="form-grid">
        <label>
          Centre
          <input
            list={id + "-centres"}
            value={activeCentre}
            onChange={(e) => {
              setCentre(e.target.value);
              setStaffId("");
            }}
          />
          <datalist id={id + "-centres"}>
            {centres.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
        </label>
        <label>
          Staff tag
          <input
            list={id + "-tags"}
            maxLength={100}
            value={tag}
            onChange={(e) => setTag(e.target.value)}
          />
          <datalist id={id + "-tags"}>
            {(suggestions?.[activeCentre] ?? []).map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
        </label>
        <label>
          <span id={id + "-staff-account"}>Staff account</span>
          <select
            aria-labelledby={id + "-staff-account"}
            value={staffId}
            onChange={(e) => setStaffId(e.target.value)}
          >
            <option value="">Select staff</option>
            {options.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
        </label>
        <div>
          <button
            type="button"
            disabled={!activeCentre.trim() || !tag.trim() || !staffId}
            onClick={() => void change("save")}
          >
            Save mapping
          </button>
        </div>
      </fieldset>
      {data && activeCentre && !options.length && (
        <p>
          Ask an administrator to add an active staff account for this centre.
        </p>
      )}
      {mappings.length > 0 && (
        <ul>
          {mappings.map((mapping) => (
            <li key={mapping.tag}>
              <strong>{mapping.tag}</strong> {mapping.staffName}{" "}
              <button
                type="button"
                className="secondary"
                disabled={busy}
                aria-label={`Edit mapping for ${mapping.tag}`}
                onClick={() => {
                  setTag(mapping.tag);
                  setStaffId(
                    options.some((person) => person.id === mapping.staffId)
                      ? mapping.staffId
                      : "",
                  );
                }}
              >
                Edit
              </button>{" "}
              <button
                type="button"
                className="secondary"
                disabled={busy}
                aria-label={`Remove mapping for ${mapping.tag}`}
                onClick={() => void change("remove", mapping.tag)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
