import { Alert, Chip, Surface } from "@heroui/react";
import { DEFAULT_REMINDER_BODY } from "@/lib/contracts";
import type { TaskFormDraft } from "@/lib/task-draft";
import { SCHEDULE_TIME_ZONE, type AppSettings, type Channel } from "@/lib/types";
import { formatTime } from "@/lib/ui";
import { useTranslations } from "../locale-provider";
import type { SchedulePreviewState } from "./use-schedule-preview";

export function TaskEditorPreview({
  draft,
  appSettings,
  selectedChannel,
  schedule,
  isPaused,
}: {
  draft: TaskFormDraft;
  appSettings: AppSettings;
  selectedChannel: Channel | null;
  schedule: SchedulePreviewState;
  isPaused: boolean;
}) {
  const { locale, t } = useTranslations();
  const displayTimeZone = appSettings.displayTimeZone || SCHEDULE_TIME_ZONE;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Surface className="flex flex-col gap-2.5 rounded-2xl p-4" variant="secondary">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted text-xs font-medium">{t("reminder.preview")}</span>
          <Chip size="sm" variant="soft">
            <Chip.Label>
              {selectedChannel
                ? `${selectedChannel.name} (${selectedChannel.type === "bark" ? "Bark" : "Ntfy"})`
                : t("reminder.detail.defaultChannel")}
            </Chip.Label>
          </Chip>
        </div>

        <div className="grid min-w-0 grid-cols-2 items-start gap-2 pt-1">
          <span className="text-accent min-w-0 text-xs font-semibold [overflow-wrap:anywhere]">
            {draft.group.trim() || appSettings.group || "Rubidium"}
          </span>
          <span className="text-muted min-w-0 text-end text-[11px] [overflow-wrap:anywhere]">
            {draft.sound.trim() || appSettings.sound || t("reminder.globalSettings")}
          </span>
        </div>
        <p className="text-foreground truncate text-sm font-semibold">
          {draft.name.trim() || t("reminder.notificationTitle")}
        </p>
        <p className="text-muted line-clamp-3 text-xs leading-relaxed">
          {draft.description.trim() || DEFAULT_REMINDER_BODY}
        </p>
      </Surface>

      <Surface className="flex flex-col gap-3 rounded-2xl p-4" variant="secondary">
        <div className="flex items-center justify-between gap-2">
          <span className="text-foreground text-xs font-semibold">{t("reminder.schedulePreview")}</span>
          <span className="text-muted text-[11px]">{displayTimeZone}</span>
        </div>

        {isPaused && <p className="text-warning text-xs">{t("reminder.noCatchUpOnPause")}</p>}

        {schedule.loading ? (
          <p className="text-muted py-4 text-center text-xs">{t("reminder.calculating")}</p>
        ) : schedule.error ? (
          <Alert status="warning">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description className="text-xs">{schedule.error}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : schedule.dates.length === 0 ? (
          <p className="text-muted py-4 text-center text-xs">{t("reminder.noOccurrences")}</p>
        ) : (
          <ol className="divide-separator/70 flex flex-col divide-y">
            {schedule.dates.slice(0, 8).map((iso, index) => (
              <li
                key={`${iso}-${index}`}
                className="flex items-center justify-between gap-2 py-2 text-xs first:pt-0 last:pb-0"
              >
                <span className="text-muted font-mono tabular-nums">#{index + 1}</span>
                <time className="text-foreground font-medium tabular-nums">
                  {formatTime(iso, { timeZone: displayTimeZone }, locale)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </Surface>
    </div>
  );
}
