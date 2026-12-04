import { Accordion, Input, Label, NumberField, TextField } from "@heroui/react";
import type { AppSettings } from "@/lib/types";
import { DateTagInput } from "../calendar-field";
import { Glyph } from "../icons";
import { useTranslations } from "../locale-provider";
import { TimeZonePicker } from "../time-zone-picker";
import type { DraftFieldsProps } from "./field-props";

export function PolicyFields({
  draft,
  onChange,
  appSettings,
}: DraftFieldsProps & { appSettings: AppSettings }) {
  const { t } = useTranslations();

  return (
    <Accordion className="rb-accordion-flush" variant="default">
      <Accordion.Item id="advanced">
        <Accordion.Heading>
          <Accordion.Trigger>
            <span className="flex items-center gap-2 text-sm font-medium">
              <Glyph name="sliders" size={15} className="text-muted" />
              {t("reminder.advanced")}
            </span>
            <Accordion.Indicator />
          </Accordion.Trigger>
        </Accordion.Heading>
        <Accordion.Panel>
          <Accordion.Body className="flex flex-col gap-4 pt-2">
            <TimeZonePicker
              id="task-timezone"
              label={t("reminder.timeZone")}
              value={draft.timeZone}
              variant="secondary"
              onChange={(timeZone) => onChange({ timeZone })}
            />

            <DateTagInput
              dates={draft.skipDates}
              label={t("reminder.skipDates")}
              variant="secondary"
              onChange={(skipDates) => onChange({ skipDates })}
            />

            {draft.preset === "weekdays" && (
              <DateTagInput
                dates={draft.includeDates}
                label={t("reminder.extraWorkdays")}
                variant="secondary"
                onChange={(includeDates) => onChange({ includeDates })}
              />
            )}

            <NumberField
              fullWidth
              maxValue={525600}
              minValue={1}
              value={draft.maxLatenessMinutes ? Number(draft.maxLatenessMinutes) : undefined}
              variant="secondary"
              onChange={(value) => onChange({ maxLatenessMinutes: Number.isFinite(value) ? String(value) : "" })}
            >
              <Label>{t("reminder.maxDelay")}</Label>
              <NumberField.Group>
                <NumberField.DecrementButton />
                <NumberField.Input placeholder={t("reminder.detail.unlimited")} />
                <NumberField.IncrementButton />
              </NumberField.Group>
            </NumberField>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                fullWidth
                maxLength={100}
                value={draft.group}
                onChange={(group) => onChange({ group })}
              >
                <Label>{t("reminder.notificationGroup")}</Label>
                <Input placeholder={appSettings.group || t("reminder.useGlobal")} variant="secondary" />
              </TextField>

              <TextField
                fullWidth
                maxLength={80}
                value={draft.sound}
                onChange={(sound) => onChange({ sound })}
              >
                <Label>{t("reminder.sound")}</Label>
                <Input placeholder={appSettings.sound || t("reminder.useGlobal")} variant="secondary" />
              </TextField>
            </div>

            <TextField fullWidth maxLength={300} value={draft.icon} onChange={(icon) => onChange({ icon })}>
              <Label>{t("reminder.detail.icon")}</Label>
              <Input placeholder={appSettings.icon || "https://…"} type="url" variant="secondary" />
            </TextField>
          </Accordion.Body>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}
