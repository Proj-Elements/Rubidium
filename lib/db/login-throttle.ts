import { createHash, randomUUID } from "node:crypto";
import { statement, transaction } from "./core";

export const LOGIN_FAILURE_WINDOW_MS = 10 * 60_000;
export const LOGIN_CLIENT_LOCKOUT_MS = 10 * 60_000;
const GLOBAL_LOCKOUT_MS = 30_000;
const CLIENT_LIMIT = 5;
const GLOBAL_LIMIT = 1000;
const MAX_CLIENTS = 1000;
const GLOBAL_KEY = "auth:login:global";
const CLIENT_KEYS = "auth:login:client:*";

interface Counter {
  count: number;
  firstFailureAt: number;
  lockedUntil: number;
  sequence: number;
  generation: string;
}

interface Reservation {
  key: string;
  client: Counter;
  aggregate: Counter;
}

function clientStateKey(clientKey: string): string {
  return `auth:login:client:${createHash("sha256").update(clientKey).digest("hex")}`;
}

function readCounter(key: string): Counter | null {
  const row = statement("SELECT value FROM runtime_state WHERE key = ?").get(key) as { value: string } | undefined;
  if (!row) return null;
  const value = JSON.parse(row.value) as Partial<Counter> | null;
  const limit = key === GLOBAL_KEY ? GLOBAL_LIMIT : CLIENT_LIMIT;
  if (!value || [value.count, value.firstFailureAt, value.lockedUntil, value.sequence]
    .some((field) => !Number.isSafeInteger(field) || Number(field) < 0)
    || Number(value.count) > limit || Number(value.sequence) < Number(value.count)
    || (Number(value.count) === limit) !== (Number(value.lockedUntil) > 0)
    || typeof value.generation !== "string" || value.generation.length !== 36) {
    throw new Error("Invalid persisted login throttle state");
  }
  return value as Counter;
}

function writeCounter(key: string, counter: Counter): void {
  statement("INSERT INTO runtime_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, JSON.stringify(counter));
}

function activeCounter(counter: Counter | null, now: number): Counter {
  if (counter && (counter.lockedUntil > now || (!counter.lockedUntil && now - counter.firstFailureAt < LOGIN_FAILURE_WINDOW_MS))) return counter;
  return { count: 0, firstFailureAt: now, lockedUntil: 0, sequence: 0, generation: randomUUID() };
}

function pruneClients(now: number): void {
  statement(`DELETE FROM runtime_state WHERE key GLOB ?
    AND json_extract(value, '$.firstFailureAt') <= ? AND json_extract(value, '$.lockedUntil') <= ?`)
    .run(CLIENT_KEYS, now - LOGIN_FAILURE_WINDOW_MS, now);
}

function clientCount(): number {
  return Number(statement("SELECT COUNT(*) total FROM runtime_state WHERE key GLOB ?").get(CLIENT_KEYS)?.total);
}

function capacityLockout(now: number): number {
  if (clientCount() < MAX_CLIENTS) return 0;
  const earliest = Number(statement("SELECT MIN(json_extract(value, '$.lockedUntil')) earliest FROM runtime_state WHERE key GLOB ?")
    .get(CLIENT_KEYS)?.earliest);
  return earliest > now ? earliest : 0;
}

function reserveAttempt(clientKey: string, now: number): Reservation | null {
  return transaction(() => {
    const aggregate = activeCounter(readCounter(GLOBAL_KEY), now);
    if (aggregate.lockedUntil > now) return null;
    const key = clientStateKey(clientKey);
    const stored = readCounter(key);
    const client = activeCounter(stored, now);
    if (client.lockedUntil > now) return null;
    if (!stored) {
      pruneClients(now);
      if (capacityLockout(now)) return null;
      if (clientCount() >= MAX_CLIENTS) {
        statement(`DELETE FROM runtime_state WHERE key = (
          SELECT key FROM runtime_state WHERE key GLOB ? AND json_extract(value, '$.lockedUntil') <= ?
          ORDER BY json_extract(value, '$.firstFailureAt'), key LIMIT 1)`)
          .run(CLIENT_KEYS, now);
      }
    }
    for (const [counter, limit, duration] of [[client, CLIENT_LIMIT, LOGIN_CLIENT_LOCKOUT_MS], [aggregate, GLOBAL_LIMIT, GLOBAL_LOCKOUT_MS]] as const) {
      counter.count += 1;
      counter.sequence += 1;
      if (counter.count >= limit) counter.lockedUntil = now + duration;
    }
    writeCounter(key, client);
    writeCounter(GLOBAL_KEY, aggregate);
    return { key, client, aggregate };
  });
}

function completeSuccessfulAttempt(reservation: Reservation): void {
  transaction(() => {
    const client = readCounter(reservation.key);
    if (client?.generation === reservation.client.generation) {
      if (client.sequence === reservation.client.sequence) {
        statement("DELETE FROM runtime_state WHERE key = ?").run(reservation.key);
      } else {
        client.count = Math.max(0, client.count - 1);
        if (client.count < CLIENT_LIMIT) client.lockedUntil = 0;
        writeCounter(reservation.key, client);
      }
    }
    const aggregate = readCounter(GLOBAL_KEY);
    if (aggregate?.generation === reservation.aggregate.generation) {
      aggregate.count = Math.max(0, aggregate.count - 1);
      if (aggregate.count < GLOBAL_LIMIT) aggregate.lockedUntil = 0;
      writeCounter(GLOBAL_KEY, aggregate);
    }
  });
}

/** Reserve the shared budget before verification; failures and interrupted checks retain their reservation. */
export function verifyWithLoginThrottle(clientKey: string, now: number, verify: () => boolean): boolean {
  if (loginThrottleRetryAfter(clientKey, now) > 0) return false;
  const reservation = reserveAttempt(clientKey, now);
  if (!reservation) return false;
  const matches = verify();
  if (matches) completeSuccessfulAttempt(reservation);
  return matches;
}

/** Read persisted client/shared lockouts, including capacity exhausted by live client locks. */
export function loginThrottleRetryAfter(clientKey: string, now: number): number {
  const aggregate = readCounter(GLOBAL_KEY);
  const client = readCounter(clientStateKey(clientKey));
  const until = Math.max(aggregate?.lockedUntil ?? 0, client?.lockedUntil ?? 0, client ? 0 : capacityLockout(now));
  return Math.max(0, Math.ceil((until - now) / 1000));
}

export function __loginThrottleClientCountForTests(): number { return clientCount(); }

export function __resetLoginThrottleForTests(): void {
  statement("DELETE FROM runtime_state WHERE key = ? OR key GLOB ?").run(GLOBAL_KEY, CLIENT_KEYS);
}

export function __pruneLoginThrottleForTests(now: number): number {
  return transaction(() => { pruneClients(now); return clientCount(); });
}
