import { DEFAULT_SETTINGS, type AppSettings } from "../types";
import { DomainError } from "../errors";
import { settingsSchema, barkSettingsSchema } from "../validation";
import { checkRevision } from "./query-helpers";
import { statement, transaction } from "./core";
import { auditEvent } from "./security";

function parseSettings(raw: string | null): AppSettings {
  let parsed: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(raw ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_SETTINGS };
    parsed = value as Record<string, unknown>;
  } catch { return { ...DEFAULT_SETTINGS }; }
  const settings = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS) as Array<keyof AppSettings>) {
    const result = settingsSchema.shape[key].safeParse(parsed[key] ?? DEFAULT_SETTINGS[key]);
    if (result.success) Object.assign(settings, { [key]: result.data });
  }
  return settings;
}

export function readSettingsState(): { settings: AppSettings; revision: number } {
  const row = statement(`SELECT (SELECT value FROM settings WHERE key = 'default') value,
    (SELECT value FROM settings WHERE key = 'revision') revision`).get() as { value: string | null; revision: string | null };
  const revision = Number(row.revision ?? 1);
  return { settings: parseSettings(row.value), revision: Number.isSafeInteger(revision) && revision >= 1 ? revision : 1 };
}
export function readSettings(): AppSettings { return readSettingsState().settings; }
export function settingsRevision(): number {
  return readSettingsState().revision;
}

export function writeSettings(settings: AppSettings, expected?: number): number {
  const parsed = settingsSchema.safeParse(settings);
  if (!parsed.success) throw new DomainError("设置格式无效");
  return transaction(() => {
    const revision = settingsRevision();
    checkRevision(revision, expected);
    const channels = statement("SELECT endpoint, device_key deviceKey FROM devices WHERE type = 'bark'").all();
    for (const channel of channels) {
      if (!barkSettingsSchema.safeParse({ ...parsed.data, ...channel }).success) throw new DomainError("Bark 密钥与通知选项合计过长");
    }
    statement("INSERT INTO settings (key, value) VALUES ('default', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(parsed.data));
    const nextRevision = revision + 1;
    statement("INSERT INTO settings (key, value) VALUES ('revision', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(nextRevision));
    auditEvent("settings.update", "default");
    return nextRevision;
  });
}
