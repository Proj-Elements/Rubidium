import { HISTORY_PRUNE_BATCH_SIZE, claimDelivery, coolingDownChannelIds, deliverySettings, dueTaskRows, endpointStateKey, extendEndpointCooldown, isolateInvalidTask, markDeliveryFailed, markDeliverySent, pruneHistory, queueTaskBatch, readRuntimeState, readSettings, transaction, writeRuntimeState } from "./db";
import { DeliveryError } from "./bark";
import { DomainError, redactSecrets } from "./errors";
import type { ChannelDeliverySettings } from "./types";
import { logError } from "./logging";
import { sendNotification } from "./notification";
import { getEnvironmentVariable } from "./environment.mjs";

let cycle: Promise<void> | null = null;
let enqueueCycle: Promise<number> | null = null;
let stopping = false;
let timer: ReturnType<typeof setInterval> | undefined;
let lastEnqueueSucceeded = true;
const MAX_ENQUEUE_PER_CYCLE = 500;
const MAX_DELIVERIES_PER_CYCLE = 20;
const DELIVERY_CONCURRENCY = 4;
const HISTORY_MAINTENANCE_INTERVAL_MS = 60_000;
const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const globalWorker = globalThis as typeof globalThis & { rubidiumSchedulerStarted?: boolean };
let nextHistoryMaintenanceAt = 0;

function pruneHistoryBatch(now: Date): number {
  const wallClock = Date.now();
  if (wallClock < nextHistoryMaintenanceAt) return 0;
  const retentionDays = readSettings().historyRetentionDays;
  if (retentionDays === 0) {
    nextHistoryMaintenanceAt = wallClock + HISTORY_MAINTENANCE_INTERVAL_MS;
    return 0;
  }
  const before = new Date(now.getTime() - retentionDays * 86_400_000).toISOString();
  const removed = pruneHistory(before, HISTORY_PRUNE_BATCH_SIZE);
  nextHistoryMaintenanceAt = removed === HISTORY_PRUNE_BATCH_SIZE ? wallClock : wallClock + HISTORY_MAINTENANCE_INTERVAL_MS;
  return removed;
}

export function __resetHistoryMaintenanceForTests(): void {
  nextHistoryMaintenanceAt = 0;
}

export async function enqueueDueOccurrences(now = new Date()): Promise<number> {
  if (enqueueCycle) return enqueueCycle;
  enqueueCycle = (async () => {
    const deadline = performance.now() + 100;
    let scheduled = 0;
    let rows = dueTaskRows(now);
    while (rows.length && scheduled < MAX_ENQUEUE_PER_CYCLE && performance.now() < deadline && !stopping) {
      let progress = 0;
      for (const task of rows) {
        try {
          const count = queueTaskBatch(task.id, now, Math.min(25, MAX_ENQUEUE_PER_CYCLE - scheduled), performance.now() + 10);
          scheduled += count; progress += count;
        } catch (error) {
          if (error instanceof Error && /cron|pattern|timezone|time zone|schedule|invalid time value/i.test(error.message)) {
            isolateInvalidTask(task.id, now);
            console.error(`[Rubidium] isolated invalid schedule ${task.id}`);
          } else throw error;
        }
        await yieldToEventLoop();
        if (scheduled >= MAX_ENQUEUE_PER_CYCLE || performance.now() >= deadline || stopping) break;
      }
      if (!progress) break;
      rows = dueTaskRows(now);
    }
    return scheduled;
  })();
  try { return await enqueueCycle; }
  finally { enqueueCycle = null; }
}

export async function processOneDelivery(
  now = new Date(),
  deliver: (settings: ChannelDeliverySettings, title: string, body: string) => Promise<void> = sendNotification,
): Promise<boolean> {
  if (stopping) return false;
  const claimAt = new Date(Math.max(now.getTime(), Date.now()));
  const excludedChannels = coolingDownChannelIds(claimAt);
  // Lease recovery and expiration still run while the endpoint is cooling
  // down; otherwise a long Retry-After would keep already-undeliverable
  // messages looking pending for days.
  const item = claimDelivery(claimAt, true, excludedChannels);
  if (!item) return false;
  let settings: ChannelDeliverySettings | undefined;
  const attempt = item.attempts + 1;
  const completedAt = (): Date => new Date(Math.max(claimAt.getTime(), Date.now()));
  try {
    settings = deliverySettings(item.deviceId, item.notification);
    await deliver(settings, item.name, item.description || "计划提醒时间已到。");
  } catch (error) {
    if (!settings && !(error instanceof DomainError)) throw error;
    const nowCompleted = completedAt();
    const message = redactSecrets(error instanceof Error ? error.message : "未知推送错误", [settings?.deviceKey ?? ""]);
    const retryAt = error instanceof DeliveryError ? error.retryAt : undefined;
    // Invalid configuration must finish its claim and wait for repair, not lease recovery.
    const permanent = !settings || error instanceof DeliveryError && error.kind === "permanent";
    const markFailed = (endpointChanged = false) => markDeliveryFailed(item.id, item.leaseUntil, attempt, message, nowCompleted,
      endpointChanged ? undefined : retryAt, permanent && !endpointChanged);
    let recorded: boolean;
    if (settings && error instanceof DeliveryError && error.scope === "endpoint") {
      const key = endpointStateKey(settings);
      recorded = transaction(() => {
        // An in-flight failure must not put a repaired channel back on hold.
        let changed = false;
        if (permanent || retryAt) {
          try { changed = key !== endpointStateKey(deliverySettings(item.deviceId)); }
          catch (lookupError) {
            if (!(lookupError instanceof DomainError)) throw lookupError;
            return markDeliveryFailed(item.id, item.leaseUntil, attempt, message, nowCompleted, undefined, true);
          }
        }
        if (!markFailed(changed)) return false;
        const delay = permanent ? 60_000 : 5000;
        extendEndpointCooldown(key, Math.max(retryAt?.getTime() ?? 0, nowCompleted.getTime() + delay));
        return true;
      });
    } else recorded = markFailed();
    if (recorded) logError("delivery.failed", new Error(message), { deliveryId: item.id, attempt });
    return true;
  }
  // A storage fault after acknowledgement must keep the claim recoverable.
  markDeliverySent(item.id, item.leaseUntil, completedAt());
  return true;
}

export async function runSchedulerCycle(now = new Date(), deliver = sendNotification): Promise<void> {
  if (stopping) return;
  try {
    await enqueueDueOccurrences(now);
    lastEnqueueSucceeded = true;
  } catch (error) {
    lastEnqueueSucceeded = false;
    logError("scheduler.enqueue.failed", error);
  }
  try {
    writeRuntimeState("scheduler_enqueue_error", lastEnqueueSucceeded ? "" : "enqueue_failed");
    if (lastEnqueueSucceeded) writeRuntimeState("scheduler_heartbeat", String(Date.now()));
  } catch (error) { logError("scheduler.heartbeat.failed", error); }
  if (cycle) return cycle;
  cycle = (async () => {
    let failure = !lastEnqueueSucceeded;
    try { pruneHistoryBatch(now); }
    catch (error) { failure = true; logError("scheduler.history-prune.failed", error); }
    let claimed = 0;
    const worker = async () => {
      while (!stopping && claimed < MAX_DELIVERIES_PER_CYCLE) {
        claimed += 1;
        if (!await processOneDelivery(now, deliver)) break;
      }
    };
    const outcomes = await Promise.allSettled(Array.from({ length: DELIVERY_CONCURRENCY }, worker));
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") { failure = true; logError("scheduler.delivery.failed", outcome.reason); }
    }
    try {
      writeRuntimeState("scheduler_error", failure || !lastEnqueueSucceeded ? "cycle_failed" : "");
      if (!failure && lastEnqueueSucceeded && !stopping) writeRuntimeState("scheduler_heartbeat", String(Date.now()));
    } catch (error) { logError("scheduler.heartbeat.failed", error); }
  })();
  try { await cycle; }
  finally { cycle = null; }
}

export function schedulerHealth(now = Date.now()): boolean {
  if (getEnvironmentVariable("DISABLE_SCHEDULER") === "1") return false;
  if (!lastEnqueueSucceeded) return false;
  if (readRuntimeState("scheduler_error") || readRuntimeState("scheduler_enqueue_error")) return false;
  const heartbeat = Number(readRuntimeState("scheduler_heartbeat") ?? 0);
  return Number.isFinite(heartbeat) && heartbeat > 0 && heartbeat <= now && now - heartbeat < 15_000;
}

export async function stopScheduler(): Promise<void> {
  stopping = true;
  if (timer) clearInterval(timer);
  globalWorker.rubidiumSchedulerStarted = false;
  await Promise.allSettled([cycle, enqueueCycle]);
  try { writeRuntimeState("scheduler_heartbeat", "0"); }
  catch { console.error("[Rubidium] could not clear shutdown heartbeat"); }
}

export function startScheduler(): void {
  if (getEnvironmentVariable("DISABLE_SCHEDULER") === "1" || globalWorker.rubidiumSchedulerStarted) return;
  stopping = false;
  globalWorker.rubidiumSchedulerStarted = true;
  const tick = () => {
    void runSchedulerCycle().catch((error) => logError("scheduler.cycle.failed", error));
  };
  timer = setInterval(tick, 2000);
  timer.unref?.();
  process.once("SIGTERM", () => { void stopScheduler(); });
  process.once("SIGINT", () => { void stopScheduler(); });
  if (process.send) process.on("message", (message: unknown) => {
    if (message && typeof message === "object" && "type" in message && message.type === "rubidium:shutdown") {
      void stopScheduler().finally(() => { if (process.connected) process.send?.({ type: "rubidium:stopped" }); });
    }
  });
  tick();
}
