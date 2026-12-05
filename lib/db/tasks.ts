import { createHash, randomUUID } from "node:crypto";
import { Cron } from "croner";
import { localDateString, nextTaskDate, previewSchedule } from "../cron";
import { taskFields } from "../contracts";
import { DomainError, redactSecrets } from "../errors";
import { SCHEDULE_TIME_ZONE, type ScheduledTask, type Task, type TaskInput } from "../types";
import { channelSecrets, checkNotificationPayload } from "./channels";
import { statement, transaction } from "./core";
import { checkRevision, likePattern } from "./query-helpers";
import { auditEvent } from "./security";

type TaskRow = {
  id: string; name: string; description: string; starts_at: string; preset: Task["preset"];
  cron: string; repeat_count: number | null; end_date: string | null; sent_count: number;
  next_run_at: string | null; last_run_at: string | null; last_error: string | null;
  status: Task["status"]; created_at: string; updated_at: string; revision: number;
  queued_count: number; pending_count?: number; paused_at: string | null; resume_at: string | null;
  time_zone: string; max_lateness_minutes: number | null;
  device_id: string; notification: string; skip_dates: string; include_dates: string;
};
const TASK_SELECT = `SELECT tasks.*, (SELECT COUNT(*) FROM deliveries
  WHERE task_id = tasks.id AND status IN ('pending', 'sending')) pending_count FROM tasks`;

function taskFromRow(row: TaskRow, secrets: string[] = []): Task {
  return {
    id: row.id, name: row.name, description: row.description, startsAt: row.starts_at,
    preset: row.preset, cron: row.cron, repeatCount: row.repeat_count, endDate: row.end_date,
    sentCount: row.sent_count, nextRunAt: row.next_run_at, lastRunAt: row.last_run_at,
    queuedCount: row.queued_count, pendingCount: row.pending_count ?? 0,
    lastError: row.last_error ? redactSecrets(row.last_error, secrets) : null, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
    revision: row.revision, timeZone: row.time_zone, maxLatenessMinutes: row.max_lateness_minutes, pausedAt: row.paused_at,
    deviceId: row.device_id, notification: JSON.parse(row.notification), skipDates: JSON.parse(row.skip_dates), includeDates: JSON.parse(row.include_dates),
  };
}
function taskRow(id: string): TaskRow | undefined {
  return statement("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow | undefined;
}

export function listTasks(): Task[] {
  const secrets = channelSecrets();
  return (statement(`${TASK_SELECT} ORDER BY created_at DESC, id`).all() as TaskRow[]).map((row) => taskFromRow(row, secrets));
}

export function activeScheduleTasks(): ScheduledTask[] {
  const rows = statement(`SELECT id, name, status, preset, cron, time_zone timeZone, next_run_at nextRunAt, paused_at pausedAt,
    end_date endDate, repeat_count repeatCount, queued_count queuedCount, skip_dates skipDates, include_dates includeDates
    FROM tasks WHERE status = 'active' AND next_run_at IS NOT NULL ORDER BY next_run_at, id`).all() as unknown as
    Array<Omit<ScheduledTask, "skipDates" | "includeDates"> & { skipDates: string; includeDates: string }>;
  return rows.map(({ skipDates, includeDates, ...task }) => ({ ...task, skipDates: JSON.parse(skipDates), includeDates: JSON.parse(includeDates) }));
}

export function tasksByIds(ids: ReadonlySet<string>): Task[] {
  if (!ids.size) return [];
  const secrets = channelSecrets();
  const rows = statement(`${TASK_SELECT} WHERE id IN (SELECT value FROM json_each(?)) ORDER BY next_run_at, id`)
    .all(JSON.stringify([...ids])) as TaskRow[];
  return rows.map((row) => taskFromRow(row, secrets));
}
export function listTasksPaginated(options: { page: number; pageSize: number; status?: Task["status"]; q?: string }): { tasks: Task[]; total: number; page: number } {
  const pageSize = Math.min(50, Math.max(1, Math.floor(options.pageSize)));
  const conditions = [options.status ? "status = ?" : "status != 'archived'"];
  const parameters: Array<string | number> = options.status ? [options.status] : [];
  if (options.q?.trim()) {
    conditions.push("(name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
    const pattern = likePattern(options.q.trim());
    parameters.push(pattern, pattern);
  }
  const where = `WHERE ${conditions.join(" AND ")}`;
  const { total } = statement(`SELECT COUNT(*) total FROM tasks ${where}`).get(...parameters) as { total: number };
  const page = Math.min(Math.max(1, Math.floor(options.page)), Math.max(1, Math.ceil(total / pageSize)));
  const rows = statement(`${TASK_SELECT} ${where} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`).all(...parameters, pageSize, (page - 1) * pageSize) as TaskRow[];
  const secrets = channelSecrets();
  return { tasks: rows.map((row) => taskFromRow(row, secrets)), total, page };
}
export function getTask(id: string): Task | null {
  const row = statement(`${TASK_SELECT} WHERE id = ?`).get(id) as TaskRow | undefined;
  return row ? taskFromRow(row, channelSecrets()) : null;
}
function startsAtToMinute(value: string): Date {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) throw new DomainError("开始时间无效");
  return new Date(Math.floor(time / 60_000) * 60_000);
}
function firstRunAt(input: TaskInput, now: Date, after?: string | null): Date {
  const next = previewSchedule(input, now, after)[0];
  if (!next) throw new DomainError("截止日期早于下一次执行时间");
  return next;
}

export function createTask(input: TaskInput, now = new Date(), idempotencyKey?: string): Task {
  return transaction(() => {
    const normalized = { name: input.name.trim(), description: input.description?.trim() || "", startsAt: startsAtToMinute(input.startsAt).toISOString(),
      preset: input.preset, cron: input.cron.trim(), repeatCount: input.repeatCount ?? null, endDate: input.endDate ?? null,
      timeZone: input.timeZone ?? SCHEDULE_TIME_ZONE, maxLatenessMinutes: input.maxLatenessMinutes ?? null,
      deviceId: input.deviceId ?? "default", notification: input.notification ?? {}, skipDates: input.skipDates ?? [], includeDates: input.includeDates ?? [] };
    const fingerprint = createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
    if (idempotencyKey) {
      const prior = statement("SELECT fingerprint, task_id FROM idempotency_keys WHERE key = ?").get(idempotencyKey) as { fingerprint: string; task_id: string } | undefined;
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new DomainError("幂等键已用于不同内容", 409);
        return getTask(prior.task_id)!;
      }
    }
    const notification = JSON.stringify(normalized.notification);
    checkNotificationPayload(normalized.deviceId, notification, normalized.name, normalized.description);
    const id = randomUUID();
    const next = firstRunAt(normalized, now).toISOString();
    statement(`INSERT INTO tasks (id, name, description, starts_at, preset, cron, repeat_count, end_date, next_run_at,
      status, created_at, updated_at, time_zone, max_lateness_minutes, device_id, notification, skip_dates, include_dates) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, normalized.name, normalized.description, normalized.startsAt, normalized.preset, normalized.cron,
        normalized.repeatCount, normalized.endDate, next, now.toISOString(), now.toISOString(), normalized.timeZone, normalized.maxLatenessMinutes,
        normalized.deviceId, notification, JSON.stringify(normalized.skipDates), JSON.stringify(normalized.includeDates));
    if (idempotencyKey) statement("INSERT INTO idempotency_keys (key, fingerprint, task_id) VALUES (?, ?, ?)").run(idempotencyKey, fingerprint, id);
    auditEvent("task.create", id);
    return getTask(id)!;
  });
}

function nextOccurrence(schedule: Cron, occurrence: Date): Date {
  const next = schedule.nextRun(occurrence);
  if (!next) throw new DomainError("Cron 表达式没有可执行的时间");
  return next;
}
function advanceSchedule(row: TaskRow, now: Date, limit: number, deadline: number, emit: (occurrence: Date) => number): { row: TaskRow; produced: number } {
  const timestamp = now.toISOString();
  if (!row.next_run_at || (row.status !== "active" && !row.paused_at)) return { row, produced: 0 };
  let through = row.paused_at && row.paused_at < timestamp ? row.paused_at : timestamp;
  const schedule = new Cron(row.cron, { timezone: row.time_zone, mode: "5-part" });
  let next: Date | null = new Date(row.next_run_at);
  let queued = row.queued_count;
  let last = row.last_run_at;
  let produced = 0;
  let status = row.status;
  let pausedAt = row.paused_at;
  let resumeAt = row.resume_at;
  let calendar: TaskInput | undefined;
  const scheduleInput = (): TaskInput => {
    if (!calendar) {
      try {
        calendar = { name: row.name, startsAt: row.starts_at, preset: row.preset, cron: row.cron, timeZone: row.time_zone, endDate: row.end_date,
          skipDates: taskFields.shape.skipDates.parse(JSON.parse(row.skip_dates)), includeDates: taskFields.shape.includeDates.parse(JSON.parse(row.include_dates)) };
      } catch { throw new Error("Invalid schedule calendar dates"); }
    }
    return calendar;
  };
  while (next) {
    if (pausedAt && next.toISOString() > pausedAt) {
      if (status === "active") {
        next = previewSchedule({ ...scheduleInput(), repeatCount: row.repeat_count === null ? null : Math.max(0, row.repeat_count - queued) }, new Date(resumeAt ?? timestamp), last)[0] ?? null;
        pausedAt = null; resumeAt = null; through = timestamp;
        if (!next) { status = "completed"; break; }
      } else if (status === "archived") { next = null; pausedAt = null; break; }
      else break;
    }
    if (next.toISOString() > through || produced >= limit || (produced > 0 && performance.now() >= deadline)) break;
    if ((row.repeat_count !== null && queued >= row.repeat_count) || (row.end_date && localDateString(next, row.time_zone) > row.end_date)) {
      status = status === "archived" ? status : "completed"; next = null; break;
    }
    const candidate: Date | null = row.preset === "once" ? null : (row.skip_dates !== "[]" || row.include_dates !== "[]") ? nextTaskDate(scheduleInput(), next) : nextOccurrence(schedule, next);
    const occurrenceAt = next.toISOString();
    queued += emit(next);
    produced += 1;
    last = occurrenceAt;
    next = candidate;
    if (!next || (row.repeat_count !== null && queued >= row.repeat_count) || (row.end_date && localDateString(next, row.time_zone) > row.end_date)) {
      status = status === "archived" ? status : "completed"; next = null;
    }
  }
  if (!next) { pausedAt = null; resumeAt = null; }
  return { row: { ...row, queued_count: queued, last_run_at: last, next_run_at: next?.toISOString() ?? null, status, paused_at: pausedAt, resume_at: resumeAt }, produced };
}
function queueBatchUnlocked(id: string, now: Date, limit: number, deadline = Infinity): number {
  const original = taskRow(id);
  if (!original) return 0;
  const timestamp = now.toISOString();
  const { total, taskTotal } = statement(`SELECT
    (SELECT COUNT(*) FROM deliveries WHERE status IN ('pending', 'sending')) total,
    (SELECT COUNT(*) FROM deliveries WHERE task_id = ? AND status IN ('pending', 'sending')) taskTotal`)
    .get(id) as { total: number; taskTotal: number };
  const capacity = Math.min(20_000 - total, 1000 - taskTotal);
  if (capacity <= 0) return 0;
  limit = Math.min(limit, capacity);
  const insert = statement(`INSERT INTO deliveries (id, task_id, occurrence_at, status, attempts, next_attempt_at,
    created_at, title, body, expires_at, activity_at, device_id, notification) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(task_id, occurrence_at) DO NOTHING`);
  const { row, produced } = advanceSchedule(original, now, limit, deadline, (occurrence) => {
    const expiresAt = original.max_lateness_minutes === null ? null : new Date(occurrence.getTime() + original.max_lateness_minutes * 60_000).toISOString();
    const status = expiresAt && expiresAt <= timestamp ? "expired" : "pending";
    return Number(insert.run(randomUUID(), id, occurrence.toISOString(), status, timestamp, timestamp, original.name, original.description, expiresAt, timestamp, original.device_id, original.notification).changes);
  });
  statement(`UPDATE tasks SET queued_count = ?, last_run_at = ?, next_run_at = ?, status = ?, paused_at = ?, resume_at = ?, last_queued_at = ? WHERE id = ?`)
    .run(row.queued_count, row.last_run_at, row.next_run_at, row.status, row.paused_at, row.resume_at, new Date().toISOString(), id);
  return produced;
}
export function queueTaskBatch(id: string, now: Date, limit = 25, deadline = Infinity): number {
  return transaction(() => queueBatchUnlocked(id, now, limit, deadline));
}
function drainForEdit(id: string, now: Date): void {
  queueBatchUnlocked(id, now, 500, performance.now() + 50);
  const row = taskRow(id)!;
  const through = row.paused_at ?? now.toISOString();
  if (row.next_run_at && row.next_run_at <= through && (row.status === "active" || row.paused_at)) {
    throw new DomainError("积压提醒过多，等待调度器补排后重试此操作", 409);
  }
}
function finishResumeBoundary(id: string, now: Date): TaskRow {
  queueBatchUnlocked(id, now, 500, performance.now() + 50);
  const row = taskRow(id)!;
  if (row.status === "active" && row.paused_at && row.next_run_at && row.next_run_at <= row.paused_at) {
    throw new DomainError("正在补排恢复前的积压提醒，等待调度器追平后重试", 409);
  }
  return row;
}
export function previewTaskUpdate(id: string, input: TaskInput, now = new Date()): Date[] | null {
  const row = taskRow(id);
  if (!row) return null;
  if (row.status === "completed" || row.status === "archived") throw new DomainError("已结束的任务不能修改，请复制为新任务", 409);
  const existing = new Set((statement("SELECT occurrence_at FROM deliveries WHERE task_id = ? AND occurrence_at >= ? ORDER BY occurrence_at LIMIT 500")
    .all(id, row.next_run_at ?? now.toISOString()) as Array<{ occurrence_at: string }>).map((item) => item.occurrence_at));
  const { row: advanced } = advanceSchedule(row, now, 500, performance.now() + 50, (occurrence) => existing.has(occurrence.toISOString()) ? 0 : 1);
  const through = advanced.paused_at ?? now.toISOString();
  if (advanced.next_run_at && advanced.next_run_at <= through && (advanced.status === "active" || advanced.paused_at)) {
    throw new DomainError("积压提醒过多，等待调度器补排后重试此操作", 409);
  }
  if (advanced.status === "completed") throw new DomainError("已完成的任务不能修改，请创建新任务", 409);
  const remaining = input.repeatCount == null ? null : Math.max(0, input.repeatCount - advanced.queued_count);
  if (remaining === 0) return [];
  const dates = previewSchedule({ ...input, repeatCount: remaining }, now, advanced.last_run_at);
  if (!dates.length) throw new DomainError("截止日期早于下一次执行时间");
  return dates;
}
export function updateTask(id: string, input: TaskInput, now = new Date(), expected?: number): Task | null {
  return transaction(() => {
    const current = taskRow(id);
    if (!current) return null;
    checkRevision(current.revision, expected);
    if (["completed", "archived"].includes(current.status)) throw new DomainError("已结束的任务不能修改，请复制为新任务", 409);
    const deviceId = input.deviceId ?? "default";
    const notification = JSON.stringify(input.notification ?? {});
    const title = input.name.trim();
    const body = input.description?.trim() || "";
    checkNotificationPayload(deviceId, notification, title, body);
    drainForEdit(id, now);
    const refreshed = taskRow(id)!;
    if (refreshed.status === "completed") throw new DomainError("已完成的任务不能修改，请创建新任务", 409);
    const finished = input.repeatCount != null && refreshed.queued_count >= input.repeatCount;
    const next = finished ? null : firstRunAt(input, now, refreshed.last_run_at);
    statement(`UPDATE tasks SET name = ?, description = ?, starts_at = ?, preset = ?, cron = ?, repeat_count = ?, end_date = ?,
      next_run_at = ?, status = ?, updated_at = ?, revision = revision + 1, time_zone = ?, max_lateness_minutes = ?, device_id = ?, notification = ?, skip_dates = ?, include_dates = ? WHERE id = ?`)
      .run(title, body, startsAtToMinute(input.startsAt).toISOString(), input.preset, input.cron.trim(),
        input.repeatCount ?? null, input.endDate ?? null, next?.toISOString() ?? null, finished ? "completed" : refreshed.status, now.toISOString(),
        input.timeZone ?? SCHEDULE_TIME_ZONE, input.maxLatenessMinutes ?? null, deviceId, notification, JSON.stringify(input.skipDates ?? []), JSON.stringify(input.includeDates ?? []), id);
    auditEvent("task.update", id);
    return getTask(id);
  });
}
export function setTaskStatus(id: string, status: Task["status"], now = new Date(), expected?: number): Task | null {
  return transaction(() => {
    let row = taskRow(id);
    if (!row) return null;
    checkRevision(row.revision, expected);
    if (row.status === "completed") throw new DomainError("已完成的任务不能恢复，请复制为新任务", 409);
    if (row.status === "archived") {
      if (status !== "active") throw new DomainError("归档任务只能恢复", 409);
      if (row.paused_at && row.next_run_at && row.next_run_at <= row.paused_at) throw new DomainError("请等待归档前的排期完成后恢复", 409);
      const remaining = row.repeat_count === null ? null : row.repeat_count - row.queued_count;
      const next = remaining === 0 ? null : previewSchedule({ ...taskFromRow(row), repeatCount: remaining }, now, row.last_run_at)[0];
      if (!next) throw new DomainError("排期已结束，请复制为新任务", 409);
      statement("UPDATE tasks SET status = 'active', paused_at = NULL, resume_at = NULL, next_run_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?")
        .run(next.toISOString(), now.toISOString(), id);
      auditEvent("task.restore", id);
      return getTask(id);
    }
    if (row.status === status) return getTask(id);
    if (status === "paused" && row.status === "active" && row.paused_at) {
      row = finishResumeBoundary(id, now);
      if (row.status === "completed" || row.status === "archived") return getTask(id);
    }
    if (status === "paused") {
      statement("UPDATE tasks SET status = 'paused', paused_at = ?, resume_at = NULL, revision = revision + 1, updated_at = ? WHERE id = ?")
        .run(row.paused_at ?? now.toISOString(), now.toISOString(), id);
    } else if (status === "active") {
      statement("UPDATE tasks SET status = 'active', resume_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?")
        .run(now.toISOString(), now.toISOString(), id);
    } else throw new DomainError("仅支持暂停或恢复任务");
    queueBatchUnlocked(id, now, 25, performance.now() + 20);
    auditEvent(`task.${status}`, id);
    return getTask(id);
  });
}
export function deleteTask(id: string, now = new Date(), expected?: number): boolean {
  return transaction(() => {
    let row = taskRow(id);
    if (!row) return false;
    checkRevision(row.revision, expected);
    if (row.status === "archived") return true;
    if (row.status === "active" && row.paused_at) row = finishResumeBoundary(id, now);
    statement("UPDATE tasks SET status = 'archived', paused_at = ?, resume_at = NULL, revision = revision + 1, updated_at = ? WHERE id = ?")
      .run(row.paused_at ?? now.toISOString(), now.toISOString(), id);
    queueBatchUnlocked(id, now, 25, performance.now() + 20);
    auditEvent("task.archive", id);
    return true;
  });
}
export function dueTaskRows(now: Date): Array<{ id: string }> {
  const boundary = new Date(now.getTime() - 60_000).toISOString();
  const query = (recent: boolean) => statement(`SELECT id FROM tasks WHERE next_run_at IS NOT NULL AND
    ((status = 'active' AND next_run_at <= ?) OR (paused_at IS NOT NULL AND next_run_at <= paused_at))
    AND next_run_at ${recent ? ">=" : "<"} ?
    AND (SELECT COUNT(*) FROM deliveries WHERE task_id = tasks.id AND status IN ('pending', 'sending')) < 1000
    ORDER BY last_queued_at IS NOT NULL, last_queued_at, next_run_at, id LIMIT 50`)
    .all(now.toISOString(), boundary) as Array<{ id: string }>;
  const recent = query(true);
  const backlog = query(false);
  return Array.from({ length: Math.max(recent.length, backlog.length) }, (_, index) => [recent[index], backlog[index]])
    .flat().filter(Boolean);
}
export function isolateInvalidTask(id: string, now: Date): void {
  statement("UPDATE tasks SET status = 'paused', paused_at = NULL, resume_at = NULL, last_error = ?, updated_at = ?, revision = revision + 1 WHERE id = ?")
    .run("排期无效，已隔离；请检查 Cron 和时区后保存", now.toISOString(), id);
}

export function permanentlyDeleteTask(id: string, revision: number): void {
  transaction(() => {
    const row = taskRow(id);
    if (!row) throw new DomainError("任务不存在", 404);
    checkRevision(row.revision, revision);
    if (row.status !== "archived") throw new DomainError("请先归档任务", 409);
    if (statement("SELECT 1 FROM deliveries WHERE task_id = ? AND status = 'sending'").get(id)) throw new DomainError("仍有发送中的请求，请稍后删除", 409);
    statement("DELETE FROM deliveries WHERE task_id = ?").run(id);
    statement("DELETE FROM tasks WHERE id = ?").run(id);
    auditEvent("task.delete", id);
  });
}
