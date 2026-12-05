import { parseDateTime } from "@internationalized/date";
import { presetCronFromParts, SCHEDULE_TIME_ZONE, type RecurrencePreset } from "./types";
import { deliverySchema, SECURITY_SESSION_PAGE_SIZE, settingsFields, taskSchema, timestampSchema, timeZoneSchema } from "./contracts";
import { isMessageKey, localeTags, translate, type Locale, type MessageKey, type MessageValues } from "./i18n";

export { SCHEDULE_TIME_ZONE };

export function deliveryQueueState(deliveries: { needsAttention: number; retrying: number }): "needsAttention" | "retrying" | "healthy" {
  if (deliveries.needsAttention > 0) return "needsAttention";
  if (deliveries.retrying > 0) return "retrying";
  return "healthy";
}

const wallFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: SCHEDULE_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function validDate(date: Date): boolean {
  return Number.isFinite(date.getTime());
}

/** HTML/Calendar wall-clock value, with a safe fallback for corrupt stored data. */
export function localInputValue(date = new Date(), timeZone = SCHEDULE_TIME_ZONE): string {
  if (!validDate(date)) return "";
  try {
    if (timeZone === SCHEDULE_TIME_ZONE) return wallFormatter.format(date).replace(" ", "T");
    return new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date).replace(" ", "T");
  } catch {
    return wallFormatter.format(date).replace(" ", "T");
  }
}

export function localDateValue(date = new Date(), timeZone = SCHEDULE_TIME_ZONE): string {
  return localInputValue(date, timeZone).slice(0, 10);
}

export function addCalendarDays(dateValue: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue) || !Number.isSafeInteger(days)) return "";
  const date = new Date(`${dateValue}T00:00:00.000Z`);
  if (!validDate(date) || date.toISOString().slice(0, 10) !== dateValue) return "";
  date.setUTCDate(date.getUTCDate() + days);
  return validDate(date) ? date.toISOString().slice(0, 10) : "";
}

export function formatRelativeCountdown(targetIso: string, nowMs: number, locale: Locale): string {
  const diffMs = Date.parse(targetIso) - nowMs;
  if (!Number.isFinite(diffMs) || diffMs <= 60_000) return "";

  const totalMinutes = Math.round(diffMs / 60_000);
  let hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (hours >= 24) {
    parts.push(translate(locale, "overview.countdownDays", { count: Math.floor(hours / 24) }));
    hours %= 24;
  }
  if (hours > 0) parts.push(translate(locale, "overview.countdownHours", { count: hours }));
  if (minutes > 0) parts.push(translate(locale, "overview.countdownMinutes", { count: minutes }));
  return parts.join(locale === "en" ? " " : "");
}

/** Preserve an unchanged saved instant; new overlap times use the earlier occurrence. */
export function toOffsetDateTime(value: string, timeZone = SCHEDULE_TIME_ZONE, savedInstant?: string): string {
  const wall = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(wall) || !timeZoneSchema.safeParse(timeZone).success) return "";
  const wallDate = new Date(wall);
  if (wallDate.toISOString().slice(0, 16) !== value) return "";
  if (timeZone === SCHEDULE_TIME_ZONE) return `${value}:00+08:00`;
  if (savedInstant && timestampSchema.safeParse(savedInstant).success) {
    const saved = new Date(Math.floor(Date.parse(savedInstant) / 60_000) * 60_000);
    if (localInputValue(saved, timeZone) === value) return saved.toISOString();
  }
  try {
    const candidate = parseDateTime(value).toDate(timeZone, "earlier");
    return localInputValue(candidate, timeZone) === value ? candidate.toISOString() : "";
  } catch {
    return "";
  }
}

export function duplicateStart(task: { startsAt: string; nextRunAt: string | null; timeZone?: string }, now = new Date()): string {
  return localInputValue(new Date(task.nextRunAt ?? task.startsAt ?? now.toISOString()), task.timeZone);
}

/** Generate preset cron without shipping the scheduler library to the browser. */
export function clientPresetCron(preset: RecurrencePreset, startsAt: string): string {
  const [date, time] = startsAt.split("T");
  if (!date || !time) return "";
  const [hour, minute] = time.split(":").map(Number);
  const day = Number(date.slice(8, 10));
  const dateValue = new Date(`${date}T00:00:00Z`);
  if (!validDate(dateValue) || dateValue.toISOString().slice(0, 10) !== date) return "";
  const weekday = dateValue.getUTCDay();
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59 || !Number.isInteger(day) || !Number.isInteger(weekday)) return "";
  return presetCronFromParts(preset, { hour, minute, day, weekday });
}

/** getRandomValues works on ordinary HTTP LAN deployments where randomUUID may be unavailable. */
export function createIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

export function formatTime(value: string | null, options?: Intl.DateTimeFormatOptions, locale: Locale = "zh-CN"): string {
  if (!value) return translate(locale, "common.noSchedule");
  const date = new Date(value);
  if (!validDate(date)) return translate(locale, "common.invalidTime");
  return new Intl.DateTimeFormat(localeTags[locale], {
    timeZone: SCHEDULE_TIME_ZONE, year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", ...options,
  }).format(date);
}

export function clockTime(value: string, timeZone = SCHEDULE_TIME_ZONE, locale: Locale = "zh-CN"): string {
  const date = new Date(value);
  if (!validDate(date)) return translate(locale, "common.invalidTime");
  return new Intl.DateTimeFormat(localeTags[locale], { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
}

export function errorMessage(error: unknown, locale?: Locale): string {
  if (!(error instanceof Error)) return translate(locale ?? "zh-CN", "common.operationFailed");
  const localized = error instanceof ApiError ? error.localized : undefined;
  if (locale && localized) return translate(locale, localized.key, localized.values);
  if (locale && error instanceof ApiError && error.status === 409
    && error.message === "记录已送达、正在发送或已过期，无法重试") {
    return translate(locale, "delivery.retryUnavailable");
  }
  if (!locale || locale === "zh-CN") return error.message;
  if (/\p{Script=Han}/u.test(error.message)) return translate(locale, "common.operationFailed");
  return error.message;
}

export function localizeDeliveryDiagnostic(message: string, locale: Locale): string {
  const key = message === "发送租约过期，上次接收状态未知，等待重试"
    ? "delivery.diagnosticLeaseExpired"
    : message === "已超过允许的延迟时间"
      ? "delivery.diagnosticExpired"
      : message === "发送进程中断，无法确认上游接收状态"
        ? "delivery.diagnosticInterrupted"
        : null;
  return key ? translate(locale, key) : message;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly localized?: { key: MessageKey; values?: MessageValues }) { super(message); }
}

function objectValue(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function nonNegativeInteger(value: unknown): boolean { return Number.isSafeInteger(value) && Number(value) >= 0; }
function dateValue(value: unknown): boolean {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}
function timestampValue(value: unknown): boolean { return timestampSchema.safeParse(value).success; }
function nullableTimestamp(value: unknown): boolean { return value === null || timestampValue(value); }
function occurrenceValue(value: unknown): value is Record<string, unknown> {
  return objectValue(value) && typeof value.taskId === "string" && timestampValue(value.occurrenceAt);
}
function bulkResultsValue(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every((item) => {
    if (!objectValue(item) || typeof item.id !== "string" || !item.id || ids.has(item.id)
      || typeof item.success !== "boolean" || (item.error !== undefined && typeof item.error !== "string")) return false;
    ids.add(item.id);
    return true;
  });
}
function epochValue(value: unknown): boolean { return nonNegativeInteger(value) && validDate(new Date(Number(value))); }
function base64Value(value: unknown, bytes?: number): boolean {
  // Repeating groups exhaust the regexp stack on valid multi-megabyte exports.
  if (typeof value !== "string" || !value || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return false;
  if (bytes === undefined) return true;
  if (value.length !== 4 * Math.ceil(bytes / 3)) return false;
  const decoded = atob(value);
  return decoded.length === bytes && btoa(decoded) === value;
}
function taskValue(value: unknown): boolean {
  // The client uses the response directly, so schema input defaults must be present.
  return objectValue(value) && ["timeZone", "deviceId", "notification", "skipDates", "includeDates"].every((key) => value[key] !== undefined)
    && taskSchema.safeParse(value).success;
}
function deliveryValue(value: unknown): boolean {
  return deliverySchema.safeParse(value).success;
}
function paginationValue(value: Record<string, unknown>): boolean {
  return nonNegativeInteger(value.total) && Number.isSafeInteger(value.page) && Number(value.page) > 0
    && Number.isSafeInteger(value.pageSize) && Number(value.pageSize) > 0 && Number(value.pageSize) <= 50;
}

export function validApiPayload(url: string, data: unknown, method = "GET"): boolean {
  if (!objectValue(data)) return false;
  const object = data;
  const path = url.split("?")[0];
  if (path === "/api/session") {
    if (method === "GET") return typeof object.authenticated === "boolean"
      && typeof object.initialized === "boolean" && typeof object.setupEnabled === "boolean"
      && typeof object.setupTokenRequired === "boolean";
    if (method === "POST") return object.authenticated === true;
    if (method === "DELETE") return object.authenticated === false;
    return false;
  }
  if (path === "/api/overview") return Array.isArray(object.tasks) && object.tasks.every(taskValue)
    && Array.isArray(object.upcoming) && object.upcoming.every(occurrenceValue)
    && Array.isArray(object.upcomingDays) && object.upcomingDays.every((item) => objectValue(item) && dateValue(item.date) && nonNegativeInteger(item.total) && nonNegativeInteger(item.hidden))
    && Array.isArray(object.recent) && object.recent.every(deliveryValue)
    && Array.isArray(object.activity) && object.activity.every((item) => objectValue(item) && dateValue(item.date) && nonNegativeInteger(item.sent))
    && objectValue(object.stats) && ["active", "paused", "todaySent", "totalSent"].every((key) => nonNegativeInteger((object.stats as Record<string, unknown>)[key]))
    && objectValue(object.deliveries) && nonNegativeInteger(object.deliveries.pending) && nonNegativeInteger(object.deliveries.retrying)
    && nonNegativeInteger(object.deliveries.needsAttention) && nullableTimestamp(object.deliveries.nextRetryAt)
    && objectValue(object.defaultChannel) && (object.defaultChannel.type === "bark" || object.defaultChannel.type === "ntfy")
    && typeof object.defaultChannel.credentialConfigured === "boolean" && timestampValue(object.serverTime)
    && (!("displayTimeZone" in object) || timeZoneSchema.safeParse(object.displayTimeZone).success);
  if (path === "/api/tasks/preview") return Array.isArray(object.dates) && object.dates.every(timestampValue);
  if (path === "/api/settings") {
    if (!Number.isSafeInteger(object.revision) || Number(object.revision) < 1) return false;
    if (object.saved === true) return true;
    return objectValue(object.settings) && settingsFields.safeParse(object.settings).success && typeof object.settings.historyRetentionDays === "number"
      && typeof object.dataDir === "string";
  }
  if (path === "/api/tasks") {
    if (method === "POST") return taskValue(object.task);
    if (method === "PATCH" || method === "DELETE") return bulkResultsValue(object.results);
    return Array.isArray(object.tasks) && object.tasks.every(taskValue) && (! ("total" in object) || paginationValue(object));
  }
  if (/^\/api\/tasks\/[^/]+$/.test(path)) {
    if (method === "DELETE") return object.archived === true || object.deleted === true;
    if (method === "GET" || method === "PUT" || method === "PATCH") return taskValue(object.task);
    return false;
  }
  if (path === "/api/deliveries") {
    if (method === "GET") return Array.isArray(object.deliveries) && object.deliveries.every(deliveryValue) && paginationValue(object);
    if (method === "PATCH") return bulkResultsValue(object.results);
    if (method === "DELETE") return nonNegativeInteger(object.removed);
    return false;
  }
  if (/^\/api\/deliveries\/[^/]+\/attempts$/.test(path)) return Array.isArray(object.attempts)
    && object.attempts.every((item) => objectValue(item) && typeof item.id === "string" && typeof item.deliveryId === "string"
      && timestampValue(item.startedAt) && nullableTimestamp(item.finishedAt) && ["sending", "sent", "failed", "interrupted"].includes(String(item.outcome))
      && (item.error === null || typeof item.error === "string"));
  if (/^\/api\/deliveries\/[^/]+\/retry$/.test(path)) return object.queued === true;
  if (/^\/api\/deliveries\/[^/]+\/cancel$/.test(path)) return object.cancelled === true;
  if (/^\/api\/deliveries\/[^/]+$/.test(path)) return object.saved === true;
  if (path === "/api/channels") {
    const channelValue = (value: unknown) => objectValue(value) && typeof value.id === "string" && typeof value.name === "string"
      && (value.type === "bark" || value.type === "ntfy") && typeof value.endpoint === "string" && typeof value.topic === "string"
      && typeof value.credentialConfigured === "boolean" && Number.isSafeInteger(value.revision) && Number(value.revision) > 0 && typeof value.isDefault === "boolean"
      && !("credential" in value) && !("deviceKey" in value);
    if (Array.isArray(object.channels)) return object.channels.every(channelValue);
    return channelValue(object.channel) || object.deleted === true;
  }
  if (/^\/api\/channels\/[^/]+\/test$/.test(path)) return object.delivered === true;
  if (path === "/api/security") {
    if (method === "GET") return Array.isArray(object.sessions) && object.sessions.every((item) => objectValue(item) && typeof item.id === "string" && epochValue(item.expiresAt))
      && Array.isArray(object.tokens) && object.tokens.every((item) => objectValue(item) && typeof item.id === "string" && typeof item.name === "string"
        && (item.scope === "read" || item.scope === "write") && epochValue(item.expiresAt)) && objectValue(object.sessionPagination)
      && paginationValue(object.sessionPagination) && Number(object.sessionPagination.pageSize) === SECURITY_SESSION_PAGE_SIZE
      && object.sessions.length <= Number(object.sessionPagination.pageSize);
    if (method !== "POST") return false;
    const results = ["saved", "revoked", "token"].filter((key) => Object.hasOwn(object, key));
    return results.length === 1 && (object.saved === true || object.revoked === true
      || (typeof object.token === "string" && object.token.length > 0));
  }
  if (path === "/api/data/export") return object.format === "rubidium-encrypted-export" && object.version === 2
    && object.schemaVersion === 6 && object.cipher === "aes-256-gcm" && object.kdf === "scrypt"
    && base64Value(object.salt, 16) && base64Value(object.iv, 12) && base64Value(object.tag, 16) && base64Value(object.payload);
  if (path === "/api/data/import") return object.imported === true;
  if (path === "/api/audit") return Array.isArray(object.events) && object.events.every((item) => objectValue(item) && typeof item.id === "string"
    && typeof item.action === "string" && typeof item.target === "string" && timestampValue(item.createdAt));
  if (path === "/api/upcoming") return Array.isArray(object.items) && object.items.every((item) => occurrenceValue(item) && typeof item.name === "string")
    && nonNegativeInteger(object.total) && (object.next === null || occurrenceValue(object.next));
  return false;
}

/** Same-origin session API; a 401 returns the entire workspace to the access gate. */
export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 30_000);
  try {
  const response = await fetch(url, {
    ...init, cache: "no-store", credentials: "same-origin",
    headers: { "content-type": "application/json", ...init?.headers },
    signal: init?.signal ? AbortSignal.any([init.signal, timeout.signal]) : timeout.signal,
  });
  if (response.status === 401 && url.split("?")[0] !== "/api/session" && typeof window !== "undefined") {
    window.dispatchEvent(new Event("rubidium:unauthorized"));
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) throw new ApiError("服务返回了非 JSON 响应，请检查网络或反向代理", response.status, { key: "errors.invalidResponse" });
  let data: T & { error?: string; errorKey?: unknown; errorValues?: unknown };
  try { data = await response.json() as T & { error?: string; errorKey?: unknown; errorValues?: unknown }; }
  catch { throw new ApiError("服务响应损坏，请重新同步", response.status, { key: "errors.corruptResponse" }); }
  if (!response.ok) {
    const key = isMessageKey(data?.errorKey) ? data.errorKey : undefined;
    const values = data?.errorValues && typeof data.errorValues === "object" && !Array.isArray(data.errorValues)
      && Object.values(data.errorValues).every((value) => typeof value === "string" || typeof value === "number")
      ? data.errorValues as MessageValues : undefined;
    throw new ApiError(typeof data?.error === "string" ? data.error : `请求失败 (${response.status})`, response.status, key ? { key, values } : undefined);
  }
  if (!validApiPayload(url, data, (init?.method ?? "GET").toUpperCase())) throw new ApiError("服务响应格式无效，请重新同步", response.status, { key: "errors.invalidPayload" });
  return data;
  } finally { clearTimeout(timer); }
}
