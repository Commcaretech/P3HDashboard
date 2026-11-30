import { test } from "node:test";
import assert from "node:assert/strict";
import { createDebouncedCommit } from "../src/lib/debounced-commit";
import { tableEmptyState } from "../src/components/ui";
import {
  formatSingaporeDateTime,
  grantStatuses,
  grantStatusTone,
  schemeLabel,
  today,
} from "../src/lib/domain";
import { alertGroup, alertGroupCounts } from "../src/lib/workflow";
import { grantFields } from "../src/components/fields";
import type { Data } from "../src/lib/types";

// A controllable clock for the debounce helper: timers fire only when the
// test advances time, so rapid typing is deterministic.
function fakeTimers() {
  let now = 0;
  const scheduled: { id: number; at: number; fn: () => void }[] = [];
  let nextId = 1;
  return {
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const id = nextId++;
        scheduled.push({ id, at: now + ms, fn });
        return id;
      },
      clearTimeout: (id: unknown) => {
        const i = scheduled.findIndex((s) => s.id === id);
        if (i >= 0) scheduled.splice(i, 1);
      },
    },
    advance(ms: number) {
      now += ms;
      for (const s of scheduled
        .filter((s) => s.at <= now)
        .sort((a, b) => a.at - b.at)) {
        const i = scheduled.findIndex((x) => x.id === s.id);
        if (i >= 0) scheduled.splice(i, 1);
        s.fn();
      }
    },
  };
}

test("typing a full search term commits only the final value, once", () => {
  const clock = fakeTimers();
  const committed: string[] = [];
  const search = createDebouncedCommit(300, (v) => committed.push(v), clock.timers);
  // "Kickboxing" typed one character at a time, 100ms apart — faster than
  // the 300ms debounce, so nothing may commit mid-word.
  for (let i = 1; i <= "Kickboxing".length; i++) {
    search.type("Kickboxing".slice(0, i));
    clock.advance(100);
  }
  assert.deepEqual(committed, []);
  clock.advance(300);
  assert.deepEqual(committed, ["Kickboxing"]);
});

test("blur flushes a pending search term immediately", () => {
  const clock = fakeTimers();
  const committed: string[] = [];
  const search = createDebouncedCommit(300, (v) => committed.push(v), clock.timers);
  search.type("Kick");
  search.flush();
  assert.deepEqual(committed, ["Kick"]);
  clock.advance(1000);
  assert.deepEqual(committed, ["Kick"]);
});

test("an unchanged search term is not recommitted, and cancel drops it", () => {
  const clock = fakeTimers();
  const committed: string[] = [];
  const search = createDebouncedCommit(300, (v) => committed.push(v), clock.timers);
  search.type("Kick");
  clock.advance(300);
  search.type("Kick");
  clock.advance(300);
  assert.deepEqual(committed, ["Kick"]);
  search.type("Kickb");
  search.cancel();
  clock.advance(1000);
  assert.deepEqual(committed, ["Kick"]);
});

test("a list shows a loading state, never a false-empty message, while loading", () => {
  assert.equal(tableEmptyState(true, 0), "loading");
  assert.equal(tableEmptyState(false, 0), "empty");
  assert.equal(tableEmptyState(true, 5), "none");
  assert.equal(tableEmptyState(false, 5), "none");
});

test("timestamps render in Singapore time, not UTC", () => {
  // 04:53 UTC is 12:53 in Singapore.
  assert.equal(
    formatSingaporeDateTime("2026-11-30T04:53:00.000Z"),
    "30/11/2026, 12:53",
  );
  assert.equal(
    formatSingaporeDateTime(new Date("2026-11-30T04:53:00.000Z")),
    "30/11/2026, 12:53",
  );
  assert.equal(formatSingaporeDateTime("not a date"), "—");
  assert.equal(formatSingaporeDateTime(""), "—");
  assert.equal(formatSingaporeDateTime(null), "—");
});

test("scheme codes expand to their full names where grants show them", () => {
  assert.equal(schemeLabel("HCG"), "HCG — Home Caregiving Grant");
  assert.equal(schemeLabel("SSS"), "SSS — Silver Support Scheme");
  assert.equal(
    schemeLabel("EASE"),
    "EASE — Enhancement for Active Seniors",
  );
  assert.equal(
    schemeLabel("PioneerDAS"),
    "PioneerDAS — Pioneer Generation Disability Assistance Scheme",
  );
  assert.equal(schemeLabel("hcg"), "hcg — Home Caregiving Grant");
  assert.equal(schemeLabel("Home Caregiving Grant"), "Home Caregiving Grant");
  assert.equal(schemeLabel("Home Therapy"), "Home Therapy");
  assert.equal(schemeLabel("Another scheme"), "Another scheme");
});

test("overdue and due-today counts agree across Dashboard and My Tasks", () => {
  const day = (offset: number) =>
    new Date(Date.parse(today()) + offset * 86400000)
      .toISOString()
      .slice(0, 10);
  const alerts = [
    { type: "Grant review", status: "Pending", dueDate: day(-30), snoozedUntil: null },
    // The audit's case: an overdue monthly check-in must count as overdue
    // too — the Dashboard used to count grant alerts only.
    { type: "Monthly check-in", status: "Pending", dueDate: day(-150), snoozedUntil: null },
    { type: "Birthday", status: "Pending", dueDate: day(0), snoozedUntil: null },
    // Snoozed into next week: upcoming, not overdue.
    { type: "Grant review", status: "Pending", dueDate: day(-5), snoozedUntil: day(5) },
    { type: "Grant review", status: "Pending", dueDate: day(10), snoozedUntil: null },
    // Completed alerts never count as overdue or due today.
    { type: "Birthday", status: "Completed", dueDate: day(-2), snoozedUntil: null },
  ];
  const counts = alertGroupCounts(alerts, alertGroup);
  assert.deepEqual(counts, {
    Overdue: 2,
    Today: 1,
    Upcoming: 2,
    Completed: 1,
  });
  // My Tasks groups through its own function (Completed / Upcoming
  // buckets); the shared counts must still agree with it.
  const tasksGroup = (a: (typeof alerts)[number]) =>
    a.status === "Completed"
      ? "Completed"
      : ["Overdue", "Today"].includes(alertGroup(a))
        ? alertGroup(a)
        : "Upcoming";
  assert.deepEqual(alertGroupCounts(alerts, tasksGroup), counts);
});

test("grant follow-up frequency options are labelled in days", () => {
  const fields = grantFields({
    people: [],
    grants: [],
    staff: [],
  } as unknown as Data);
  const frequency = fields.find((f) => f.key === "followUpFrequency");
  assert.deepEqual(frequency?.options, [
    { value: "Automatic", label: "Automatic" },
    { value: "Once", label: "Once" },
    { value: "7", label: "7 days" },
    { value: "14", label: "14 days" },
    { value: "30", label: "30 days" },
    { value: "90", label: "90 days" },
  ]);
  const scheme = fields.find((f) => f.key === "scheme");
  assert.match(scheme?.hint ?? "", /Home Caregiving Grant \(HCG\)/);
  assert.match(scheme?.hint ?? "", /Silver Support Scheme \(SSS\)/);
});

test("grant statuses each get a colour, and Receiving / Completed differ", () => {
  assert.equal(grantStatusTone("Receiving"), "info");
  assert.equal(grantStatusTone("Completed"), "success");
  assert.notEqual(grantStatusTone("Receiving"), grantStatusTone("Completed"));
  assert.ok(!(grantStatuses as readonly string[]).includes("Received"));
  for (const status of grantStatuses)
    assert.match(
      grantStatusTone(status),
      /^(success|warning|danger|info|neutral)$/,
    );
  assert.equal(grantStatusTone("Something unknown"), "neutral");
  // The grant form can no longer offer "Received" as a status.
  const fields = grantFields({
    people: [],
    grants: [],
    staff: [],
  } as unknown as Data);
  const status = fields.find((f) => f.key === "status");
  assert.ok(status?.options?.every((o) => o.value !== "Received"));
  assert.ok(status?.options?.some((o) => o.value === "Completed"));
});
