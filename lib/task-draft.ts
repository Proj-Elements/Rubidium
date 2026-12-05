import { clientPresetCron, duplicateStart, localInputValue, toOffsetDateTime } from "./ui";
import { SCHEDULE_TIME_ZONE, type RecurrencePreset, type Task, type TaskInput } from "./types";

export type TaskEditorState =
  | { mode: "create"; instanceId?: number }
  | { mode: "edit"; task: Task }
  | { mode: "duplicate"; task: Task };

export type TaskEndMode = "never" | "afterCount" | "onDate";

export interface TaskFormDraft {
  name: string;
  description: string;
  wallStart: string;
  preset: RecurrencePreset;
  cron: string;
  endMode: TaskEndMode;
  repeatCount: number;
  endDate: string;
  timeZone: string;
  deviceId: string;
  skipDates: string[];
  includeDates: string[];
  maxLatenessMinutes: string;
  group: string;
  sound: string;
  icon: string;
}

export function buildTaskDraft(
  state: TaskEditorState | null,
  suffix: string,
  now: Date,
): TaskFormDraft {
  const defaultWall = localInputValue(new Date(now.getTime() + 10 * 60_000), SCHEDULE_TIME_ZONE);
  if (!state || state.mode === "create") {
    return {
      name: "",
      description: "",
      wallStart: defaultWall,
      preset: "once",
      cron: clientPresetCron("once", defaultWall) || "0 9 * * *",
      endMode: "never",
      repeatCount: 5,
      endDate: "",
      timeZone: SCHEDULE_TIME_ZONE,
      deviceId: "default",
      skipDates: [],
      includeDates: [],
      maxLatenessMinutes: "",
      group: "",
      sound: "",
      icon: "",
    };
  }

  const task = state.task;
  const timeZone = task.timeZone || SCHEDULE_TIME_ZONE;
  const wallStart =
    state.mode === "duplicate"
      ? duplicateStart(task, now)
      : localInputValue(new Date(task.startsAt), timeZone) || defaultWall;
  const endMode: TaskEndMode =
    task.endDate !== null ? "onDate" : task.repeatCount !== null ? "afterCount" : "never";

  return {
    name: state.mode === "duplicate" ? `${task.name}${suffix}`.slice(0, 80) : task.name,
    description: task.description,
    wallStart,
    preset: task.preset,
    cron:
      task.preset === "custom"
        ? task.cron
        : clientPresetCron(task.preset, wallStart) || task.cron,
    endMode,
    repeatCount: task.repeatCount ?? 5,
    endDate: task.endDate ?? "",
    timeZone,
    deviceId: task.deviceId || "default",
    skipDates: [...task.skipDates],
    includeDates: [...task.includeDates],
    maxLatenessMinutes:
      task.maxLatenessMinutes !== null ? String(task.maxLatenessMinutes) : "",
    group: task.notification?.group ?? "",
    sound: task.notification?.sound ?? "",
    icon: task.notification?.icon ?? "",
  };
}

export function resolveDraftCron(draft: TaskFormDraft): string {
  return draft.preset === "custom"
    ? draft.cron
    : clientPresetCron(draft.preset, draft.wallStart) || draft.cron;
}

export function updateTaskDraft(
  draft: TaskFormDraft,
  patch: Partial<TaskFormDraft>,
): TaskFormDraft {
  const updated = { ...draft, ...patch };
  if (patch.wallStart !== undefined || patch.preset !== undefined) {
    if (updated.preset !== "custom") {
      updated.cron = clientPresetCron(updated.preset, updated.wallStart) || updated.cron;
    }
  }
  if (patch.preset !== undefined && updated.preset !== "weekdays") {
    updated.includeDates = [];
  }
  return updated;
}

export function buildTaskPayload(
  draft: TaskFormDraft,
  fallbackName: string,
  savedInstant?: string,
): TaskInput | null {
  if (draft.preset !== "once" && draft.endMode === "onDate" && !draft.endDate) return null;

  const startsAt = toOffsetDateTime(draft.wallStart, draft.timeZone, savedInstant);
  if (!startsAt) return null;

  const repeatCount =
    draft.preset === "once"
      ? 1
      : draft.endMode === "afterCount"
        ? draft.repeatCount
        : null;
  const endDate =
    draft.preset === "once"
      ? null
      : draft.endMode === "onDate" && draft.endDate
        ? draft.endDate
        : null;
  const lateness = draft.maxLatenessMinutes.trim()
    ? Number(draft.maxLatenessMinutes.trim())
    : null;
  const notification: Record<string, string> = {};
  if (draft.sound.trim()) notification.sound = draft.sound.trim();
  if (draft.group.trim()) notification.group = draft.group.trim();
  if (draft.icon.trim()) notification.icon = draft.icon.trim();

  return {
    name: draft.name.trim() || fallbackName,
    description: draft.description,
    startsAt,
    preset: draft.preset,
    cron: resolveDraftCron(draft).trim(),
    repeatCount,
    endDate,
    timeZone: draft.timeZone,
    maxLatenessMinutes:
      Number.isSafeInteger(lateness) && (lateness ?? 0) > 0 ? lateness : null,
    deviceId: draft.deviceId || "default",
    notification,
    skipDates: draft.skipDates,
    includeDates: draft.preset === "weekdays" ? draft.includeDates : [],
  };
}
