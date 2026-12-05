import {
  Description,
  Input,
  Label,
  NumberField,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
} from "@heroui/react";
import { Segment } from "@heroui-pro/react";
import { resolveDraftCron, type TaskEndMode } from "@/lib/task-draft";
import type { RecurrencePreset } from "@/lib/types";
import { DateOnlyField, DateTimeField } from "../calendar-field";
import { useTranslations } from "../locale-provider";
import type { DraftFieldsProps } from "./field-props";

const PRESETS: RecurrencePreset[] = ["once", "daily", "weekdays", "weekly", "monthly", "custom"];

export function ScheduleFields({ draft, onChange, endDateError }: DraftFieldsProps & { endDateError?: string }) {
  const { t, tx } = useTranslations();

  return (
    <>
      <DateTimeField
        label={t("reminder.startTime")}
        value={draft.wallStart}
        variant="secondary"
        onChange={(wallStart) => onChange({ wallStart })}
      />

      <div className="flex flex-col gap-2">
        <Label>{t("reminder.repeat")}</Label>
        <ToggleButtonGroup
          disallowEmptySelection
          isDetached
          aria-label={t("reminder.repeat")}
          className="grid w-full grid-cols-3 gap-1.5"
          selectedKeys={[draft.preset]}
          selectionMode="single"
          onSelectionChange={(keys) => {
            const selected = keys.values().next().value;
            if (typeof selected !== "string") return;
            onChange({ preset: selected as RecurrencePreset });
          }}
        >
          {PRESETS.map((preset) => (
            <ToggleButton
              key={preset}
              className="h-9 w-full min-w-0 justify-center rounded-xl px-2 text-xs font-medium"
              id={preset}
              variant="default"
            >
              {t(`preset.${preset}`)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </div>

      {draft.preset === "custom" ? (
        <TextField
          fullWidth
          isRequired
          name="cron"
          value={draft.cron}
          onChange={(cron) => onChange({ cron })}
        >
          <Label>{t("reminder.cron")}</Label>
          <Input className="font-mono" placeholder="0 9 * * 1-5" variant="secondary" />
          <Description>{tx("tasks.cronHelper")}</Description>
        </TextField>
      ) : (
        <div className="bg-surface-secondary flex items-center justify-between rounded-xl px-3 py-2">
          <span className="text-muted text-xs">{tx("tasks.cronPresetHint")}</span>
          <code className="text-foreground font-mono text-xs font-medium">{resolveDraftCron(draft)}</code>
        </div>
      )}

      {draft.preset !== "once" && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label>{t("reminder.endCondition")}</Label>
            <Segment
              aria-label={t("reminder.endCondition")}
              className="rb-segment-h9"
              selectedKey={draft.endMode}
              onSelectionChange={(key) => onChange({ endMode: String(key) as TaskEndMode })}
            >
              <Segment.Item id="never">{t("reminder.never")}</Segment.Item>
              <Segment.Item id="afterCount">{t("reminder.afterCount")}</Segment.Item>
              <Segment.Item id="onDate">{t("reminder.onDate")}</Segment.Item>
            </Segment>
          </div>

          {draft.endMode === "afterCount" && (
            <div className="flex flex-col gap-1.5">
              <Label>{t("reminder.repeatCount")}</Label>
              <NumberField
                aria-label={t("reminder.repeatCount")}
                className="w-40"
                maxValue={100000}
                minValue={1}
                value={draft.repeatCount}
                variant="secondary"
                onChange={(value) => onChange({ repeatCount: Number.isFinite(value) ? Math.max(1, value) : 1 })}
              >
                <NumberField.Group>
                  <NumberField.DecrementButton />
                  <NumberField.Input />
                  <NumberField.IncrementButton />
                </NumberField.Group>
              </NumberField>
            </div>
          )}

          {draft.endMode === "onDate" && (
            <DateOnlyField
              errorMessage={endDateError}
              isInvalid={Boolean(endDateError)}
              label={t("reminder.endDate")}
              minValue={draft.wallStart.slice(0, 10)}
              value={draft.endDate}
              variant="secondary"
              onChange={(endDate) => onChange({ endDate })}
            />
          )}
        </div>
      )}
    </>
  );
}
