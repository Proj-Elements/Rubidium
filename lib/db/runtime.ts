import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ChannelDeliverySettings } from "../types";
import { barkPushUrl } from "../bark";
import { ntfyPublishUrl } from "../ntfy";
import { connection, databasePath, statement } from "./core";

export function compactDatabase(): void {
  const db = connection();
  db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
}

export function writeRuntimeState(key: string, value: string): void {
  statement("INSERT INTO runtime_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

/** Identify the endpoint, credential and optional Ntfy topic that share a cooldown. */
export function endpointStateKey(settings: Pick<ChannelDeliverySettings, "channelType" | "endpoint" | "deviceKey" | "topic">): string {
  const url = settings.channelType === "ntfy"
    ? ntfyPublishUrl(settings.endpoint, settings.topic)
    : barkPushUrl(settings.endpoint);
  const identity = `${url.toString()}\n${settings.deviceKey}${settings.channelType === "ntfy" ? `\nntfy:${settings.topic}` : ""}`;
  return `endpoint:${createHash("sha256").update(identity).digest("hex")}`;
}

function legacyEndpointStateKey(settings: Pick<ChannelDeliverySettings, "channelType" | "endpoint" | "deviceKey" | "topic">): string {
  const identity = settings.channelType === "ntfy"
    ? `${settings.endpoint}\n${settings.deviceKey}\nntfy:${settings.topic}`
    : `${settings.endpoint}\n${settings.deviceKey}`;
  return `endpoint:${createHash("sha256").update(identity).digest("hex")}`;
}

/** Read live cooldowns without loading every channel when all endpoints are healthy. */
export function coolingDownChannelIds(now: Date): string[] {
  const cooldowns = new Set((statement("SELECT key FROM runtime_state WHERE key GLOB 'endpoint:*' AND CAST(value AS INTEGER) > ?")
    .all(now.getTime()) as Array<{ key: string }>).map((row) => row.key));
  if (!cooldowns.size) return [];
  const channels = statement("SELECT id, endpoint, device_key deviceKey, type channelType, topic FROM devices")
    .all() as Array<Pick<ChannelDeliverySettings, "channelType" | "endpoint" | "deviceKey" | "topic"> & { id: string }>;
  const activeIdentities = new Set<string>();
  for (const channel of channels) {
    const canonicalKey = endpointStateKey(channel);
    if (cooldowns.has(canonicalKey) || cooldowns.has(legacyEndpointStateKey(channel))) activeIdentities.add(canonicalKey);
  }
  return channels.filter((channel) => activeIdentities.has(endpointStateKey(channel))).map((channel) => channel.id);
}

export function extendEndpointCooldown(key: string, until: number): void {
  const upsert = statement(`INSERT INTO runtime_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE
    SET value = CAST(MAX(CAST(runtime_state.value AS INTEGER), CAST(excluded.value AS INTEGER)) AS TEXT)`);
  upsert.run(key, String(until));
  const channels = statement("SELECT endpoint, device_key deviceKey, type channelType, topic FROM devices")
    .all() as Array<Pick<ChannelDeliverySettings, "channelType" | "endpoint" | "deviceKey" | "topic">>;
  for (const channel of channels) {
    if (endpointStateKey(channel) === key) upsert.run(legacyEndpointStateKey(channel), String(until));
  }
}
export function readRuntimeState(key: string): string | null {
  return (statement("SELECT value FROM runtime_state WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
}
export function databaseIsWritable(): boolean {
  try {
    const db = connection();
    db.exec("BEGIN IMMEDIATE");
    try { statement("INSERT OR REPLACE INTO runtime_state (key, value) VALUES ('health_probe', ?)").run(new Date().toISOString()); }
    finally { db.exec("ROLLBACK"); }
    return true;
  } catch { return false; }
}
export function __databasePathForTests(): string { return databasePath(); }
export function __rawDatabaseForTests(): DatabaseSync { return connection(); }
