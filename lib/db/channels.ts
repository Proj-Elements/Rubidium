import { randomUUID } from "node:crypto";
import type { Channel, ChannelDeliverySettings, ChannelInput, ChannelType, Task } from "../types";
import { DEFAULT_REMINDER_BODY, channelFields, taskFields } from "../contracts";
import { BarkDeliveryError, barkPayload } from "../bark";
import { barkSettingsSchema } from "../validation";
import { DomainError } from "../errors";
import { replaceLogSecrets, setLogSecret } from "../logging";
import { statement, transaction } from "./core";
import { auditEvent } from "./security";
import { checkRevision } from "./query-helpers";
import { readSettings } from "./settings";

function redactStoredSecret(secret: string): void {
  if (!secret) return;
  let encoded = secret;
  try { encoded = encodeURIComponent(secret); } catch { encoded = secret; }
  for (const [table, column] of [["tasks", "last_error"], ["deliveries", "last_error"], ["delivery_attempts", "error"]]) {
    for (const variant of new Set([secret, encoded, JSON.stringify(secret).slice(1, -1)])) {
      statement(`UPDATE ${table} SET ${column} = REPLACE(${column}, ?, '[redacted]') WHERE INSTR(${column}, ?) > 0`).run(variant, variant);
    }
  }
}

export function refreshChannelLogSecrets(): void {
  const rows = statement("SELECT id, device_key FROM devices").all() as Array<{ id: string; device_key: string }>;
  replaceLogSecrets("channel:", rows.map(({ id, device_key }) => [`channel:${id}`, device_key] as const));
}

export function listChannels(): Channel[] {
  const rows = statement("SELECT id, name, type, endpoint, topic, device_key, revision FROM devices ORDER BY id <> 'default', name, id").all() as Array<{
    id: string; name: string; type: ChannelType; endpoint: string; topic: string; device_key: string; revision: number;
  }>;
  return rows.map(({ device_key, ...row }) => ({ ...row, credentialConfigured: Boolean(device_key), isDefault: row.id === "default" }));
}

export function deliverySettings(deviceId: string, notification = "{}"): ChannelDeliverySettings {
  const defaults = readSettings();
  const device = statement("SELECT endpoint, device_key deviceKey, type channelType, topic FROM devices WHERE id = ?")
    .get(deviceId) as Pick<ChannelDeliverySettings, "endpoint" | "deviceKey" | "channelType" | "topic"> | undefined;
  if (!device) throw new DomainError("渠道不存在", 404);
  // Persisted notification options may customize presentation, never channel identity.
  let options: Task["notification"];
  try { options = taskFields.shape.notification.parse(JSON.parse(notification)); }
  catch { throw new DomainError("通知配置无效，等待修复后重试", 409); }
  return { ...defaults, ...device, ...options };
}

export function checkNotificationPayload(deviceId: string, notification: string, title: string, body: string): void {
  const settings = deliverySettings(deviceId, notification);
  if (settings.channelType !== "bark") return;
  try { barkPayload(settings, title, body || DEFAULT_REMINDER_BODY); }
  catch (error) {
    if (error instanceof BarkDeliveryError) throw new DomainError(error.message);
    throw error;
  }
}

export function channelSecrets(): string[] {
  return (statement("SELECT device_key FROM devices").all() as Array<{ device_key: string }>).map((row) => row.device_key);
}

export function saveChannel(input: ChannelInput & { id?: string; revision?: number; clearCredential?: boolean }): Channel {
  if (input.clearCredential && input.credential?.trim()) throw new DomainError("不能同时清除并填写渠道凭据");
  const parsed = channelFields.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]?.message ?? "渠道配置无效");
  const value = parsed.data;
  const id = input.id ?? randomUUID();
  const saved = transaction(() => {
    const existing = statement("SELECT endpoint, device_key, type, topic, revision FROM devices WHERE id = ?").get(id) as {
      endpoint: string; device_key: string; type: ChannelType; topic: string; revision: number;
    } | undefined;
    if (!existing && id !== "default" && (statement("SELECT COUNT(*) total FROM devices WHERE id <> 'default'").get() as { total: number }).total >= 100) throw new DomainError("最多配置 100 个额外渠道", 409);
    if (input.id && !existing) throw new DomainError("渠道不存在", 404);
    if (existing) checkRevision(existing.revision, input.revision);
    if (existing && existing.type === "bark" && value.type === "bark" && existing.endpoint !== value.endpoint && !value.credential) throw new DomainError("更换 Bark 地址需要填写新的 Device Key");
    if (existing?.type === "ntfy" && value.type === "ntfy" && existing.device_key && existing.endpoint !== value.endpoint && !value.credential && !input.clearCredential) {
      throw new DomainError("更换 Ntfy 地址需要重新填写或显式清除已保存的凭据");
    }
    const credential = input.clearCredential ? "" : value.credential || (existing?.type === value.type ? existing.device_key : "");
    if (value.type === "bark") {
      if (!credential && id !== "default") throw new DomainError("请输入 Bark Device Key");
      if (existing && existing.type !== "bark" && !credential) throw new DomainError("切换为 Bark 时请输入 Device Key");
      if (!barkSettingsSchema.safeParse({ ...readSettings(), endpoint: value.endpoint, deviceKey: credential }).success) throw new DomainError("Bark 地址或 Device Key 格式无效");
    }
    const revision = (existing?.revision ?? 0) + 1;
    statement(`INSERT INTO devices (id, name, type, endpoint, topic, device_key, revision) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, type=excluded.type, endpoint=excluded.endpoint, topic=excluded.topic,
      device_key=excluded.device_key, revision=excluded.revision`)
      .run(id, value.name, value.type, value.endpoint, value.topic, credential, revision);
    if (existing?.device_key && existing.device_key !== credential) redactStoredSecret(existing.device_key);
    if (existing && (existing.endpoint !== value.endpoint || existing.device_key !== credential || existing.type !== value.type || existing.topic !== value.topic)) {
      statement("UPDATE deliveries SET next_attempt_at = ?, manual_only = 0 WHERE device_id = ? AND status = 'pending'").run(new Date().toISOString(), id);
    }
    auditEvent(existing ? "channel.update" : "channel.create", id);
    return {
      channel: { id, name: value.name, type: value.type, endpoint: value.endpoint, topic: value.topic, credentialConfigured: Boolean(credential), revision, isDefault: id === "default" },
      credential,
    };
  });
  setLogSecret(`channel:${id}`, saved.credential);
  return saved.channel;
}

export function removeChannel(id: string, revision: number): void {
  transaction(() => {
    if (id === "default") throw new DomainError("默认渠道不能删除");
    const existing = statement("SELECT revision FROM devices WHERE id = ?").get(id) as { revision: number } | undefined;
    if (!existing) throw new DomainError("渠道不存在", 404);
    checkRevision(existing.revision, revision);
    if (statement("SELECT 1 FROM tasks WHERE device_id = ? LIMIT 1").get(id) || statement("SELECT 1 FROM deliveries WHERE device_id = ? AND status IN ('pending','sending') LIMIT 1").get(id)) throw new DomainError("渠道仍被任务或队列使用，请先重新分配或删除相关任务", 409);
    statement("DELETE FROM devices WHERE id = ?").run(id);
    auditEvent("channel.delete", id);
  });
  setLogSecret(`channel:${id}`, null);
}
