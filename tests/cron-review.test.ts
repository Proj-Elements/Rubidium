import assert from "node:assert/strict";
import { test } from "node:test";
import { Cron } from "croner";
import { calendarDays, localDateString, nextTaskDate, previewSchedule, upcomingWeekDetails } from "../lib/cron";
import type { ScheduledTask, TaskInput } from "../lib/types";

test("repeated schedules share calendar searches without mixing task limits or time zones", (context) => {
  const next = context.mock.method(Cron.prototype, "nextRun");
  const now = new Date("2030-11-03T00:00:00Z");
  const tasks: ScheduledTask[] = Array.from({ length: 100 }, (_, index) => ({
    id: `task-${String(index).padStart(3, "0")}`, name: "Repeated schedule", status: "active", preset: "custom",
    cron: "* * * * *", timeZone: "UTC", nextRunAt: now.toISOString(), pausedAt: null,
    repeatCount: null, queuedCount: 0, endDate: null, skipDates: [], includeDates: [],
  }));
  const details = upcomingWeekDetails(tasks, now, { timeZone: "UTC" });
  assert.deepEqual(details.upcomingDays.map((day) => day.total), Array<number>(7).fill(100 * 1440));
  assert.deepEqual(details.upcoming.slice(0, 4).map((item) => item.taskId), tasks.slice(0, 4).map((task) => task.id));
  assert.ok(next.mock.callCount() <= 10, `repeated calendar searches: ${next.mock.callCount()} Croner calls`);

  const mixed: ScheduledTask[] = [
    { ...tasks[0], cron: "0 9 * * *", repeatCount: 2 },
    { ...tasks[1], cron: "0 9 * * *", repeatCount: 4 },
    { ...tasks[2], cron: "0 9 * * *", timeZone: "Asia/Kathmandu", repeatCount: 3 },
  ].map((task) => ({ ...task, nextRunAt: nextTaskDate(task, new Date(now.getTime() - 1)).toISOString() }));
  const combined = upcomingWeekDetails(mixed, now, { timeZone: "UTC", perDay: 20 });
  const separate = mixed.flatMap((task) => upcomingWeekDetails([task], now, { timeZone: "UTC", perDay: 20 }).upcoming)
    .sort((left, right) => left.occurrenceAt.localeCompare(right.occurrenceAt) || left.taskId.localeCompare(right.taskId));
  assert.deepEqual(combined.upcoming, separate);
});

test("a full year of additional workdays does not exhaust a single task's forecast budget", (context) => {
  const next = context.mock.method(Cron.prototype, "nextRun");
  const task: ScheduledTask = {
    id: "workdays", name: "Workdays", preset: "weekdays", status: "active", cron: "0 9 * * 1-5", timeZone: "Asia/Shanghai",
    nextRunAt: "2030-11-04T01:00:00.000Z", pausedAt: null, repeatCount: null, queuedCount: 0, endDate: null, skipDates: [],
    includeDates: Array.from({ length: 366 }, (_, index) => new Date(Date.UTC(2030, 10, 4 + index)).toISOString().slice(0, 10)),
  };
  const details = upcomingWeekDetails([task], new Date("2030-11-04T00:00:00Z"));
  assert.deepEqual(details.upcomingDays.map((day) => day.total), [1, 1, 1, 1, 1, 1, 1]);
  assert.ok(next.mock.callCount() <= 200, `forecast searched unrelated additional dates: ${next.mock.callCount()} Croner calls`);
});

test("additional workdays are ordered, deduplicated, and constrained by skip dates and inclusive cutoff", () => {
  const input: TaskInput = {
    name: "Workday exceptions", startsAt: "2030-11-08T01:00:00Z", preset: "weekdays", cron: "0 9 * * 1-5", timeZone: "Asia/Shanghai",
    repeatCount: null, endDate: "2030-11-10", skipDates: ["2030-11-09"], includeDates: ["2030-11-10", "2030-11-10", "2030-11-08"],
  };
  assert.deepEqual(previewSchedule(input, new Date("2030-11-08T00:00:00Z")).map((date) => date.toISOString()), [
    "2030-11-08T01:00:00.000Z", "2030-11-10T01:00:00.000Z",
  ]);
  assert.equal(nextTaskDate(input, new Date("2030-11-10T01:00:00Z")).toISOString(), "2030-11-11T01:00:00.000Z");
});

test("exception-date forecasts follow Croner across DST and fractional time-zone offsets", () => {
  for (const [zone, now] of [
    ["America/New_York", "2026-03-07T00:00:00Z"], ["America/New_York", "2026-11-01T00:00:00Z"],
    ["Australia/Lord_Howe", "2026-10-03T00:00:00Z"], ["Asia/Kathmandu", "2026-11-26T22:17:00Z"],
    ["Pacific/Kiritimati", "2026-11-26T22:17:00Z"],
  ]) {
    const current = new Date(now);
    const days = calendarDays(current, "UTC");
    const daily = new Cron("30 2 * * *", { timezone: zone, mode: "5-part" });
    const includeDates = [1, 2, 3].map((index) => localDateString(new Date(current.getTime() + index * 86_400_000), zone));
    const weekday = new Intl.DateTimeFormat("en", { timeZone: zone, weekday: "short" });
    const expected: Date[] = [];
    for (let cursor = daily.nextRun(new Date(current.getTime() - 1)); cursor && cursor.getTime() < days[6].end; cursor = daily.nextRun(cursor)) {
      if (!["Sat", "Sun"].includes(weekday.format(cursor)) || includeDates.includes(localDateString(cursor, zone))) expected.push(cursor);
    }
    const input = { cron: "30 2 * * 1-5", timeZone: zone, skipDates: [], includeDates };
    assert.equal(nextTaskDate(input, new Date(current.getTime() - 1)).toISOString(), expected[0].toISOString(), zone);
    const task: ScheduledTask = {
      ...input, id: "dst", name: "DST", status: "active", preset: "weekdays", nextRunAt: expected[0].toISOString(),
      pausedAt: null, repeatCount: null, queuedCount: 0, endDate: null,
    };
    const actual = upcomingWeekDetails([task], current, { timeZone: "UTC" });
    assert.deepEqual(actual.upcoming.map((item) => item.occurrenceAt), expected.map((date) => date.toISOString()), zone);
  }
});

test("previews started inside a clock transition use the next chronological worker occurrence", () => {
  for (const [timeZone, startsAt, cron, expected] of [
    ["America/New_York", "2026-11-01T06:30:00Z", "*/10 * * * *", "2026-11-01T07:00:00.000Z"],
    ["America/New_York", "2026-03-08T07:10:00Z", "30 2 * * *", "2026-03-08T07:30:00.000Z"],
    ["Australia/Lord_Howe", "2026-04-04T14:50:00Z", "45 1 * * *", "2026-04-04T15:15:00.000Z"],
  ]) {
    const now = new Date(startsAt);
    const input: TaskInput = { name: "Clock transition", startsAt, cron, timeZone, preset: "custom", repeatCount: 1 };
    assert.deepEqual(previewSchedule(input, now).map((date) => date.toISOString()), [expected], `${timeZone} ${startsAt}`);
    assert.equal(nextTaskDate(input, new Date(now.getTime() - 1)).toISOString(), expected);
    const task: ScheduledTask = { ...input, cron, timeZone, preset: "custom", id: "overdue", status: "active", pausedAt: null,
      nextRunAt: new Date(now.getTime() - 86_400_000).toISOString(), repeatCount: null, queuedCount: 0, endDate: null, skipDates: [], includeDates: [] };
    assert.equal(upcomingWeekDetails([task], now).upcoming[0].occurrenceAt, expected);
  }
});

test("a clock-change weekday does not skip the following make-up workdays in the forecast", () => {
  const now = new Date("2027-04-29T00:00:00Z");
  const task: ScheduledTask = { id: "cairo", name: "Cairo workdays", status: "active", preset: "weekdays", cron: "0 9 * * 1-5",
    timeZone: "Africa/Cairo", nextRunAt: "2027-04-29T07:00:00.000Z", repeatCount: 4, queuedCount: 0, pausedAt: null, endDate: null,
    skipDates: [], includeDates: ["2027-05-01", "2027-05-02"] };
  const forecast = upcomingWeekDetails([task], now, { timeZone: task.timeZone });
  assert.deepEqual(forecast.upcoming.map((item) => item.occurrenceAt), [
    "2027-04-29T07:00:00.000Z", "2027-04-30T06:00:00.000Z", "2027-05-01T06:00:00.000Z", "2027-05-02T06:00:00.000Z",
  ]);
  assert.deepEqual(forecast.upcomingDays.map((day) => day.total), [1, 1, 1, 1, 0, 0, 0]);
});

test("identical overdue forecasts share the jump to the current minute", (context) => {
  const next = context.mock.method(Cron.prototype, "nextRun");
  const now = new Date("2030-11-04T00:00:00Z");
  const tasks: ScheduledTask[] = Array.from({ length: 100 }, (_, index) => ({ id: `task-${index}`, name: "Overdue", status: "active",
    preset: "custom", cron: "* * * * *", timeZone: "UTC", nextRunAt: "2030-11-03T23:59:00Z", repeatCount: null, queuedCount: 0,
    endDate: null, pausedAt: null, skipDates: [], includeDates: [] }));
  const forecast = upcomingWeekDetails(tasks, now, { timeZone: "UTC" });
  assert.deepEqual(forecast.upcomingDays.map((day) => day.total), Array<number>(7).fill(144_000));
  assert.ok(next.mock.callCount() <= 10, `${next.mock.callCount()} searches for one shared overdue schedule`);
});

test("dense schedules do not replay the whole clock overlap for every occurrence", (context) => {
  const next = context.mock.method(Cron.prototype, "nextRun");
  const task = { cron: "* * * * *", timeZone: "America/New_York", skipDates: ["2026-12-25"] };
  let cursor = new Date("2026-11-01T04:59:00Z");
  for (let minute = 0; minute < 60; minute += 1) cursor = nextTaskDate(task, cursor);
  assert.equal(cursor.toISOString(), "2026-11-01T05:59:00.000Z");
  assert.ok(next.mock.callCount() <= 180, `${next.mock.callCount()} searches for 60 minutes`);
});

test("forecast cache keeps identical DST cursor timestamps independent of task order", () => {
  const now = new Date("2026-11-01T06:30:00.001Z");
  const continuation: ScheduledTask = { id: "finite", name: "Repeated 01:30", status: "active", preset: "custom", cron: "*/10 * * * *",
    timeZone: "America/New_York", nextRunAt: "2026-11-01T06:30:00.000Z", repeatCount: 2, queuedCount: 0, endDate: null,
    pausedAt: null, skipDates: [], includeDates: [] };
  const overdue = { ...continuation, id: "overdue", nextRunAt: "2026-11-01T04:00:00.000Z", repeatCount: null };
  const forecast = (tasks: ScheduledTask[]) => upcomingWeekDetails(tasks, now, { timeZone: "UTC" });
  assert.deepEqual(forecast([continuation]).upcoming, []);
  const expected = forecast([overdue]);
  for (const order of [[continuation, overdue], [overdue, continuation]]) assert.deepEqual(forecast(order), expected);
});
