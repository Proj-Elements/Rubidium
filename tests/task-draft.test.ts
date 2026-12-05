import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildTaskDraft,
  buildTaskPayload,
  resolveDraftCron,
  updateTaskDraft,
  type TaskFormDraft,
} from "../lib/task-draft";
import { SCHEDULE_TIME_ZONE, type Task } from "../lib/types";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    name: "Reminder",
    description: "Original message",
    startsAt: "2030-01-02T01:30:00.000Z",
    preset: "daily",
    cron: "30 9 * * *",
    timeZone: "Asia/Shanghai",
    status: "active",
    deviceId: "default",
    notification: { sound: "bell", group: "Personal", icon: "https://example.test/icon.png" },
    skipDates: ["2030-01-04"],
    includeDates: ["2030-01-05"],
    sentCount: 0,
    queuedCount: 0,
    pendingCount: 0,
    repeatCount: 3,
    endDate: null,
    maxLatenessMinutes: null,
    revision: 1,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z",
    nextRunAt: "2030-01-02T01:30:00.000Z",
    lastRunAt: null,
    pausedAt: null,
    lastError: null,
    ...overrides,
  };
}

test("create drafts use the supplied clock for a deterministic start", () => {
  const now = new Date("2030-01-02T01:00:00.000Z");
  const draft = buildTaskDraft(null, " (copy)", now);

  assert.equal(draft.wallStart, "2030-01-02T09:10");
  assert.equal(draft.preset, "once");
  assert.equal(draft.cron, "10 9 * * *");
  assert.equal(draft.timeZone, SCHEDULE_TIME_ZONE);
  assert.equal(draft.repeatCount, 5);
  assert.deepEqual(draft.skipDates, []);
  assert.deepEqual(draft.includeDates, []);
  assert.deepEqual(buildTaskDraft({ mode: "create" }, "", now), draft);
});

test("editing preserves the saved instant in the second DST overlap", () => {
  const savedInstant = "2030-11-03T06:30:00.000Z";
  const task = makeTask({
    startsAt: savedInstant,
    timeZone: "America/New_York",
    preset: "once",
    cron: "30 1 * * *",
    repeatCount: 1,
    endDate: null,
  });
  const draft = buildTaskDraft({ mode: "edit", task }, " (copy)", new Date("2030-01-01T00:00:00.000Z"));
  const payload = buildTaskPayload(draft, "Fallback", savedInstant);

  assert.equal(draft.wallStart, "2030-11-03T01:30");
  assert.equal(payload?.startsAt, savedInstant);
  assert.equal(payload?.repeatCount, 1);
  assert.equal(payload?.endDate, null);
  assert.deepEqual(payload?.notification, task.notification);
  assert.deepEqual(payload?.skipDates, task.skipDates);
  assert.deepEqual(payload?.includeDates, []);
  assert.notStrictEqual(draft.skipDates, task.skipDates);
  assert.notStrictEqual(draft.includeDates, task.includeDates);
});

test("duplicate drafts keep copied arrays and notification overrides", () => {
  const task = makeTask({
    name: "R".repeat(78),
    startsAt: "2030-03-01T00:00:00.000Z",
    nextRunAt: "2031-03-15T07:45:00.000Z",
    preset: "weekly",
    timeZone: "UTC",
    skipDates: ["2031-03-20", "2031-03-21"],
    includeDates: ["2031-03-22"],
    notification: { sound: "chime", group: "Team", icon: "https://example.test/copy.png" },
  });
  const draft = buildTaskDraft(
    { mode: "duplicate", task },
    "-copy",
    new Date("2030-01-01T00:00:00.000Z"),
  );

  assert.equal(draft.name, `${"R".repeat(78)}-c`);
  assert.equal(draft.wallStart, "2031-03-15T07:45");
  assert.equal(draft.cron, "45 7 * * 6");
  assert.deepEqual(draft.skipDates, task.skipDates);
  assert.deepEqual(draft.includeDates, task.includeDates);
  assert.notStrictEqual(draft.skipDates, task.skipDates);
  assert.notStrictEqual(draft.includeDates, task.includeDates);
  assert.deepEqual(
    { sound: draft.sound, group: draft.group, icon: draft.icon },
    task.notification,
  );
});

test("schedule updates recalculate preset cron and retain custom fallback behavior", () => {
  const original = buildTaskDraft({ mode: "create" }, "", new Date("2030-01-02T01:00:00.000Z"));
  const weekdays = updateTaskDraft(original, {
    preset: "weekdays",
    includeDates: ["2030-01-06"],
  });
  const moved = updateTaskDraft(weekdays, { wallStart: "2030-01-03T10:25" });

  assert.equal(weekdays.cron, "10 9 * * 1-5");
  assert.equal(moved.cron, "25 10 * * 1-5");
  assert.deepEqual(moved.includeDates, ["2030-01-06"]);

  const custom = updateTaskDraft(moved, { preset: "custom" });
  const customMoved = updateTaskDraft(custom, { wallStart: "2030-01-04T11:30" });
  assert.equal(customMoved.cron, moved.cron);
  assert.deepEqual(custom.includeDates, []);

  const invalidWall = updateTaskDraft(original, { wallStart: "not-a-date" });
  assert.equal(invalidWall.cron, original.cron);
  assert.equal(resolveDraftCron(invalidWall), original.cron);
  assert.deepEqual(updateTaskDraft(weekdays, { name: "Updated" }).includeDates, weekdays.includeDates);
  assert.deepEqual(updateTaskDraft(weekdays, { preset: "daily" }).includeDates, []);
});

test("payload termination follows once, never, count, and end-date modes", () => {
  const draft = buildTaskDraft({ mode: "create" }, "", new Date("2030-01-02T01:00:00.000Z"));
  const base: TaskFormDraft = {
    ...draft,
    name: "  Morning  ",
    wallStart: "2030-02-03T09:15",
    timeZone: "UTC",
    preset: "daily" as const,
    cron: "15 9 * * *",
    repeatCount: 7,
    endDate: "2030-02-28",
  };
  const compile = (patch: Partial<TaskFormDraft>) =>
    buildTaskPayload({ ...base, ...patch }, "Fallback title");

  const once = compile({ preset: "once", endMode: "onDate" });
  assert.equal(once?.repeatCount, 1);
  assert.equal(once?.endDate, null);
  assert.equal(compile({ endMode: "never" })?.repeatCount, null);
  assert.equal(compile({ endMode: "never" })?.endDate, null);
  assert.equal(compile({ endMode: "afterCount" })?.repeatCount, 7);
  assert.equal(compile({ endMode: "afterCount" })?.endDate, null);
  assert.equal(compile({ endMode: "onDate" })?.repeatCount, null);
  assert.equal(compile({ endMode: "onDate" })?.endDate, "2030-02-28");
  assert.equal(compile({ endMode: "onDate", endDate: "" }), null);
  assert.equal(compile({})?.name, "Morning");
});

test("date termination cannot compile without an end date", () => {
  const draft = {
    ...buildTaskDraft({ mode: "create" }, "", new Date("2030-01-02T01:00:00.000Z")),
    wallStart: "2030-02-03T09:15",
    timeZone: "UTC",
    preset: "daily" as const,
    endMode: "onDate" as const,
    endDate: "",
  };

  assert.equal(buildTaskPayload(draft, "Fallback"), null);
});

test("payload trims notification overrides and emits only populated weekday dates", () => {
  const draft = {
    ...buildTaskDraft({ mode: "create" }, "", new Date("2030-01-02T01:00:00.000Z")),
    name: "  ",
    wallStart: "2030-02-03T09:15",
    timeZone: "UTC",
    preset: "weekdays" as const,
    cron: " 15 9 * * 1-5 ",
    endMode: "never" as const,
    group: "  group  ",
    sound: "  ",
    icon: " https://example.test/icon.png ",
    skipDates: ["2030-02-04"],
    includeDates: ["2030-02-09"],
    maxLatenessMinutes: " 17 ",
  };
  const payload = buildTaskPayload(draft, "Default title");

  assert.equal(payload?.name, "Default title");
  assert.equal(payload?.cron, "15 9 * * 1-5");
  assert.deepEqual(payload?.notification, {
    group: "group",
    icon: "https://example.test/icon.png",
  });
  assert.equal(payload?.maxLatenessMinutes, 17);
  assert.deepEqual(payload?.skipDates, ["2030-02-04"]);
  assert.deepEqual(payload?.includeDates, ["2030-02-09"]);
  assert.deepEqual(
    buildTaskPayload({ ...draft, preset: "daily" }, "Fallback")?.includeDates,
    [],
  );
  assert.equal(buildTaskPayload({ ...draft, maxLatenessMinutes: "0" }, "Fallback")?.maxLatenessMinutes, null);
  assert.equal(buildTaskPayload({ ...draft, maxLatenessMinutes: "2.5" }, "Fallback")?.maxLatenessMinutes, null);
});

test("invalid time zones and nonexistent wall times cannot compile", () => {
  const draft = {
    ...buildTaskDraft({ mode: "create" }, "", new Date("2030-01-02T01:00:00.000Z")),
    wallStart: "2030-02-03T09:15",
    timeZone: "Mars/Olympus",
  };

  assert.equal(buildTaskPayload(draft, "Fallback"), null);
  assert.equal(
    buildTaskPayload(
      { ...draft, wallStart: "2026-03-08T02:30", timeZone: "America/New_York" },
      "Fallback",
    ),
    null,
  );
});
