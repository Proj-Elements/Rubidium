import { randomUUID } from "node:crypto";
import { DomainError, redactSecrets } from "../errors";
import type { Delivery, DeliveryAttempt, DeliveryFilter } from "../types";
import { channelSecrets, checkNotificationPayload } from "./channels";
import { AUTOMATIC_RETRY, statement, transaction } from "./core";
import { likePattern } from "./query-helpers";
import { auditEvent } from "./security";

export const HISTORY_PRUNE_BATCH_SIZE = 100;

// The activity timestamp is also the delivery edit revision. Advance it even
// when two mutations share a clock tick or the wall clock moves backwards.
const NEXT_DELIVERY_ACTIVITY = "CASE WHEN activity_at >= ? THEN strftime('%Y-%m-%dT%H:%M:%fZ', activity_at, '+0.001 seconds') ELSE ? END";

export interface DeliverySummary { pending: number; retrying: number; needsAttention: number; nextRetryAt: string | null }
export function deliverySummary(): DeliverySummary {
  return statement(`SELECT COUNT(*) pending, COUNT(CASE WHEN ${AUTOMATIC_RETRY} THEN 1 END) retrying,
    COUNT(CASE WHEN status = 'pending' AND manual_only = 1 THEN 1 END) needsAttention,
    MIN(CASE WHEN status = 'pending' AND ${AUTOMATIC_RETRY} THEN next_attempt_at END) nextRetryAt
    FROM deliveries WHERE status IN ('pending', 'sending')`).get() as unknown as DeliverySummary;
}
export interface ClaimedDelivery { id: string; taskId: string; occurrenceAt: string; attempts: number; name: string; description: string; leaseUntil: string; deviceId: string; notification: string }
/**
 * Recover expired leases and expire overdue messages. Passing false performs
 * that maintenance without handing a send attempt to a cooling-down worker.
 */
export function claimDelivery(now = new Date(), claimPending = true, excludedDevices: string[] = []): ClaimedDelivery | null {
  return transaction(() => {
    const timestamp = now.toISOString();
    const recovered = statement(`UPDATE deliveries SET status = 'pending', lease_until = NULL, attempts = attempts + 1,
      activity_at = ${NEXT_DELIVERY_ACTIVITY}, last_error = '发送租约过期，上次接收状态未知，等待重试' WHERE id IN (
        SELECT id FROM deliveries WHERE status = 'sending' AND lease_until <= ? ORDER BY lease_until, id LIMIT 100
      ) RETURNING id, task_id`).all(timestamp, timestamp, timestamp) as Array<{ id: string; task_id: string }>;
    for (const row of recovered) {
      statement(`UPDATE delivery_attempts SET outcome = 'interrupted', finished_at = ?, error = '发送进程中断，无法确认上游接收状态'
        WHERE outcome = 'sending' AND delivery_id = ? AND lease_token <= ?`).run(timestamp, row.id, timestamp);
    }
    const expired = statement(`UPDATE deliveries SET status = 'expired', activity_at = ${NEXT_DELIVERY_ACTIVITY}, last_error = '已超过允许的延迟时间'
      WHERE id IN (SELECT id FROM deliveries WHERE status = 'pending' AND expires_at <= ? ORDER BY expires_at, id LIMIT 250)
      RETURNING task_id`).all(timestamp, timestamp, timestamp) as Array<{ task_id: string }>;
    for (const taskId of new Set([...recovered, ...expired].map((row) => row.task_id))) refreshTaskError(taskId);
    if (!claimPending) return null;
    const row = statement(`SELECT id, task_id taskId, occurrence_at occurrenceAt, attempts, title name, body description, device_id deviceId, notification FROM deliveries
      WHERE status = 'pending' AND manual_only = 0 AND next_attempt_at <= ? AND (expires_at IS NULL OR expires_at > ?)
      ${excludedDevices.length ? `AND device_id NOT IN (${excludedDevices.map(() => "?").join(",")})` : ""}
      ORDER BY next_attempt_at, occurrence_at, created_at, id LIMIT 1`).get(timestamp, timestamp, ...excludedDevices) as Omit<ClaimedDelivery, "leaseUntil"> | undefined;
    if (!row) return null;
    const leaseUntil = new Date(now.getTime() + 120_000).toISOString();
    statement(`UPDATE deliveries SET status = 'sending', lease_until = ?, activity_at = ${NEXT_DELIVERY_ACTIVITY} WHERE id = ?`)
      .run(leaseUntil, timestamp, timestamp, row.id);
    statement("INSERT INTO delivery_attempts (id, delivery_id, lease_token, started_at, outcome) VALUES (?, ?, ?, ?, 'sending')")
      .run(randomUUID(), row.id, leaseUntil, timestamp);
    statement(`DELETE FROM delivery_attempts WHERE delivery_id = ? AND id NOT IN (
      SELECT id FROM delivery_attempts WHERE delivery_id = ? ORDER BY started_at DESC, id DESC LIMIT 100
    )`).run(row.id, row.id);
    return { ...row, leaseUntil };
  });
}
function refreshTaskError(taskId: string): void {
  statement(`UPDATE tasks SET last_error = (SELECT last_error FROM deliveries WHERE task_id = ? AND status IN ('pending', 'sending')
    AND last_error IS NOT NULL ORDER BY activity_at DESC LIMIT 1) WHERE id = ?`).run(taskId, taskId);
}
export function markDeliverySent(id: string, leaseUntil: string, now = new Date()): void {
  transaction(() => {
    const timestamp = now.toISOString();
    const changed = statement(`UPDATE deliveries SET status = 'sent', attempts = attempts + 1, delivered_at = ?, activity_at = ${NEXT_DELIVERY_ACTIVITY}, last_error = NULL,
      lease_until = NULL WHERE id = ? AND status = 'sending' AND lease_until = ?`).run(timestamp, timestamp, timestamp, id, leaseUntil);
    if (!changed.changes) return;
    statement("UPDATE delivery_attempts SET outcome = 'sent', finished_at = ? WHERE delivery_id = ? AND lease_token = ? AND outcome = 'sending'")
      .run(now.toISOString(), id, leaseUntil);
    const { task_id: taskId } = statement("SELECT task_id FROM deliveries WHERE id = ?").get(id) as { task_id: string };
    statement("UPDATE tasks SET sent_count = sent_count + 1 WHERE id = ?").run(taskId);
    refreshTaskError(taskId);
  });
}
export function markDeliveryFailed(id: string, leaseUntil: string, attempts: number, error: string, now = new Date(), retryAt?: Date, manualOnly = false): boolean {
  return transaction(() => {
    const message = redactSecrets(error, channelSecrets());
    const delay = Math.min(5 * 2 ** Math.min(Math.max(attempts - 1, 0), 10), 3600) * 1000;
    const next = new Date(Math.max(now.getTime() + delay, retryAt?.getTime() ?? 0)).toISOString();
    const timestamp = now.toISOString();
    const changed = statement(`UPDATE deliveries SET status = 'pending', attempts = ?, next_attempt_at = ?, last_error = ?, lease_until = NULL,
      activity_at = ${NEXT_DELIVERY_ACTIVITY}, manual_only = ? WHERE id = ? AND status = 'sending' AND lease_until = ?`).run(attempts, next, message, timestamp, timestamp, Number(manualOnly), id, leaseUntil);
    if (!changed.changes) return false;
    statement("UPDATE delivery_attempts SET outcome = 'failed', finished_at = ?, error = ? WHERE delivery_id = ? AND lease_token = ? AND outcome = 'sending'")
      .run(now.toISOString(), message, id, leaseUntil);
    const { task_id: taskId } = statement("SELECT task_id FROM deliveries WHERE id = ?").get(id) as { task_id: string };
    refreshTaskError(taskId);
    return true;
  });
}
function deliveryRows(where: string, parameters: Array<string | number>, limit: number, offset: number): Delivery[] {
  const rows = statement(`SELECT id, task_id taskId, title taskName, body description, occurrence_at occurrenceAt, status, attempts, last_error lastError,
    next_attempt_at nextAttemptAt, delivered_at deliveredAt, created_at createdAt, activity_at updatedAt, expires_at expiresAt, manual_only manualOnly, device_id deviceId FROM deliveries ${where}
    ORDER BY activity_at DESC, occurrence_at DESC, id LIMIT ? OFFSET ?`).all(...parameters, limit, offset) as unknown as Delivery[];
  const secrets = channelSecrets();
  return rows.map((row) => ({ ...row, manualOnly: Boolean(row.manualOnly), lastError: row.lastError ? redactSecrets(row.lastError, secrets) : null }));
}

export function recentDeliveries(): Delivery[] { return deliveryRows("", [], 5, 0); }

export function listDeliveries(options: { page: number; pageSize: number; status?: DeliveryFilter; q?: string }): { deliveries: Delivery[]; total: number; page: number } {
  const conditions: string[] = [];
  const parameters: Array<string | number> = [];
  if (options.status === "retrying") conditions.push(`status IN ('pending', 'sending') AND ${AUTOMATIC_RETRY}`);
  else if (options.status) { conditions.push("status = ?"); parameters.push(options.status); }
  if (options.q?.trim()) {
    conditions.push("(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')");
    const pattern = likePattern(options.q.trim());
    parameters.push(pattern, pattern);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const { total } = statement(`SELECT COUNT(*) total FROM deliveries ${where}`).get(...parameters) as { total: number };
  const pageSize = Math.min(50, Math.max(1, Math.floor(options.pageSize)));
  const page = Math.min(Math.max(1, Math.floor(options.page)), Math.max(1, Math.ceil(total / pageSize)));
  return { deliveries: deliveryRows(where, parameters, pageSize, (page - 1) * pageSize), total, page };
}
export function deliveryAttempts(id: string): DeliveryAttempt[] {
  const secrets = channelSecrets();
  return (statement(`SELECT id, delivery_id deliveryId, started_at startedAt, finished_at finishedAt, outcome, error
    FROM delivery_attempts WHERE delivery_id = ? ORDER BY started_at DESC, id DESC LIMIT 100`).all(id) as unknown as DeliveryAttempt[])
    .map((row) => ({ ...row, error: row.error ? redactSecrets(row.error, secrets) : null }));
}
export function retryDeliveryResult(id: string, now = new Date()): "queued" | "missing" | "conflict" {
  return transaction(() => {
    const row = statement("SELECT status, expires_at FROM deliveries WHERE id = ?").get(id) as { status: string; expires_at: string | null } | undefined;
    if (!row) return "missing";
    const timestamp = now.toISOString();
    if (row.status !== "pending" || (row.expires_at !== null && row.expires_at <= timestamp)) return "conflict";
    const changed = statement(`UPDATE deliveries SET next_attempt_at = ?, activity_at = ${NEXT_DELIVERY_ACTIVITY}, manual_only = 0 WHERE id = ? AND status = 'pending' AND (expires_at IS NULL OR expires_at > ?)`)
      .run(timestamp, timestamp, timestamp, id, timestamp).changes;
    if (!changed) return "conflict";
    auditEvent("delivery.retry", id);
    return "queued";
  });
}
export function retryDelivery(id: string, now = new Date()): boolean { return retryDeliveryResult(id, now) === "queued"; }
export function cancelDeliveryResult(id: string, now = new Date()): "cancelled" | "missing" | "conflict" {
  return transaction(() => {
    const timestamp = now.toISOString();
    const row = statement(`UPDATE deliveries SET status = 'cancelled', last_error = NULL, activity_at = ${NEXT_DELIVERY_ACTIVITY} WHERE id = ? AND status = 'pending' RETURNING task_id`)
      .get(timestamp, timestamp, id) as { task_id: string } | undefined;
    if (!row) return statement("SELECT 1 FROM deliveries WHERE id = ?").get(id) ? "conflict" : "missing";
    refreshTaskError(row.task_id);
    auditEvent("delivery.cancel", id);
    return "cancelled";
  });
}
export function cancelDelivery(id: string, now = new Date()): boolean { return cancelDeliveryResult(id, now) === "cancelled"; }
export function pruneHistory(before: string, limit = HISTORY_PRUNE_BATCH_SIZE): number {
  const batchSize = Number.isFinite(limit) ? Math.min(HISTORY_PRUNE_BATCH_SIZE, Math.max(1, Math.floor(limit))) : HISTORY_PRUNE_BATCH_SIZE;
  return transaction(() => {
    const removed = Number(statement(`DELETE FROM deliveries WHERE id IN (SELECT id FROM deliveries WHERE status IN ('sent', 'cancelled', 'expired')
      AND activity_at < ? ORDER BY activity_at LIMIT ?)`).run(before, batchSize).changes);
    if (removed) auditEvent("history.prune", `${before}:${removed}`);
    return removed;
  });
}

export function editDelivery(id: string, title: string, body: string, expected: string, now = new Date()): void {
  transaction(() => {
    const timestamp = now.toISOString();
    const changed = statement(`UPDATE deliveries SET title = ?, body = ?, manual_only = 0, next_attempt_at = ?, activity_at = ${NEXT_DELIVERY_ACTIVITY}
      WHERE id = ? AND status = 'pending' AND activity_at = ? AND (expires_at IS NULL OR expires_at > ?) RETURNING device_id, notification`)
      .get(title, body, timestamp, timestamp, timestamp, id, expected, timestamp) as { device_id: string; notification: string } | undefined;
    if (!changed) throw new DomainError("消息状态已变化，请刷新后重试", 409);
    checkNotificationPayload(changed.device_id, changed.notification, title, body);
    auditEvent("delivery.edit", id);
  });
}
