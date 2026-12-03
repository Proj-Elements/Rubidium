"use client";

import {
  Button,
  Calendar,
  Chip,
  DateField,
  DatePicker,
  Description,
  FieldError,
  Label,
  TimeField,
} from "@heroui/react";
import { parseDate, parseTime, type CalendarDate, type Time } from "@internationalized/date";
import { useState } from "react";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";

function safeParseDate(dateText: string): CalendarDate | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return null;
  try {
    return parseDate(dateText);
  } catch {
    return null;
  }
}

function safeParseTime(timeText: string): Time | null {
  if (!/^\d{2}:\d{2}$/.test(timeText)) return null;
  try {
    return parseTime(`${timeText}:00`);
  } catch {
    return null;
  }
}

function CalendarPopoverContent({ label }: { label: string }) {
  return (
    <Calendar aria-label={label}>
      <Calendar.Header>
        <Calendar.YearPickerTrigger>
          <Calendar.YearPickerTriggerHeading />
          <Calendar.YearPickerTriggerIndicator />
        </Calendar.YearPickerTrigger>
        <Calendar.NavButton slot="previous" />
        <Calendar.NavButton slot="next" />
      </Calendar.Header>
      <Calendar.Grid>
        <Calendar.GridHeader>
          {(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}
        </Calendar.GridHeader>
        <Calendar.GridBody>{(date) => <Calendar.Cell date={date} />}</Calendar.GridBody>
      </Calendar.Grid>
      <Calendar.YearPickerGrid>
        <Calendar.YearPickerGridBody>
          {({ year }) => <Calendar.YearPickerCell year={year} />}
        </Calendar.YearPickerGridBody>
      </Calendar.YearPickerGrid>
    </Calendar>
  );
}

/** Wall-clock YYYY-MM-DDTHH:mm picker composed from HeroUI DatePicker + TimeField. */
export function DateTimeField({
  label,
  value,
  onChange,
  variant = "secondary",
  isInvalid = false,
  errorMessage,
  description,
}: {
  label: string;
  value: string;
  onChange: (nextValue: string) => void;
  variant?: "primary" | "secondary";
  isInvalid?: boolean;
  errorMessage?: string;
  description?: string;
}) {
  const { t } = useTranslations();
  const [datePart = "", timePart = "09:00"] = value.split("T");
  const parsedDate = safeParseDate(datePart);
  const parsedTime = safeParseTime(timePart.slice(0, 5));

  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_9rem]">
        <DatePicker
          aria-label={label}
          isInvalid={isInvalid}
          value={parsedDate}
          onChange={(nextDate) => {
            if (!nextDate) return;
            const time = parsedTime
              ? `${String(parsedTime.hour).padStart(2, "0")}:${String(parsedTime.minute).padStart(2, "0")}`
              : "09:00";
            onChange(`${nextDate.toString()}T${time}`);
          }}
        >
          <DateField.Group fullWidth variant={variant}>
            <DateField.Input>
              {(segment) => <DateField.Segment segment={segment} />}
            </DateField.Input>
            <DateField.Suffix>
              <DatePicker.Trigger aria-label={t("calendar.chooseDate")}>
                <DatePicker.TriggerIndicator />
              </DatePicker.Trigger>
            </DateField.Suffix>
          </DateField.Group>
          <DatePicker.Popover>
            <CalendarPopoverContent label={t("calendar.chooseDate")} />
          </DatePicker.Popover>
        </DatePicker>

        <TimeField
          aria-label={t("calendar.time")}
          granularity="minute"
          hourCycle={24}
          isInvalid={isInvalid}
          value={parsedTime}
          onChange={(nextTime) => {
            if (!nextTime) return;
            const date = parsedDate ? parsedDate.toString() : new Date().toISOString().slice(0, 10);
            const hh = String(nextTime.hour).padStart(2, "0");
            const mm = String(nextTime.minute).padStart(2, "0");
            onChange(`${date}T${hh}:${mm}`);
          }}
        >
          <TimeField.Group fullWidth variant={variant}>
            <TimeField.Prefix>
              <Glyph name="clock" size={14} className="text-muted" />
            </TimeField.Prefix>
            <TimeField.Input>
              {(segment) => <TimeField.Segment segment={segment} />}
            </TimeField.Input>
          </TimeField.Group>
        </TimeField>
      </div>
      {isInvalid && errorMessage ? (
        <FieldError>{errorMessage}</FieldError>
      ) : description ? (
        <Description>{description}</Description>
      ) : null}
    </div>
  );
}

/** Single YYYY-MM-DD picker built on HeroUI DatePicker. */
export function DateOnlyField({
  label,
  value,
  onChange,
  minValue,
  variant = "secondary",
  isInvalid = false,
  errorMessage,
}: {
  label: string;
  value: string;
  onChange: (nextValue: string) => void;
  minValue?: string;
  variant?: "primary" | "secondary";
  isInvalid?: boolean;
  errorMessage?: string;
}) {
  const { t } = useTranslations();
  const parsedValue = safeParseDate(value);
  const parsedMin = minValue ? safeParseDate(minValue) ?? undefined : undefined;

  return (
    <DatePicker
      aria-label={label}
      isInvalid={isInvalid}
      minValue={parsedMin}
      value={parsedValue}
      onChange={(nextDate) => onChange(nextDate ? nextDate.toString() : "")}
    >
      <Label>{label}</Label>
      <DateField.Group fullWidth variant={variant}>
        <DateField.Input>
          {(segment) => <DateField.Segment segment={segment} />}
        </DateField.Input>
        <DateField.Suffix>
          <DatePicker.Trigger aria-label={t("calendar.chooseDate")}>
            <DatePicker.TriggerIndicator />
          </DatePicker.Trigger>
        </DateField.Suffix>
      </DateField.Group>
      {isInvalid && errorMessage && <FieldError>{errorMessage}</FieldError>}
      <DatePicker.Popover>
        <CalendarPopoverContent label={t("calendar.chooseDate")} />
      </DatePicker.Popover>
    </DatePicker>
  );
}

/** Multi-date tag editor for skipDates / includeDates (YYYY-MM-DD[]). */
export function DateTagInput({
  label,
  dates,
  onChange,
  variant = "secondary",
}: {
  label: string;
  dates: string[];
  onChange: (nextDates: string[]) => void;
  variant?: "primary" | "secondary";
}) {
  const { t, tx } = useTranslations();
  const [draftDate, setDraftDate] = useState<CalendarDate | null>(null);

  function addDraft() {
    if (!draftDate) return;
    const formatted = draftDate.toString();
    if (!dates.includes(formatted)) {
      onChange([...dates, formatted].sort());
    }
    setDraftDate(null);
  }

  return (
    <div className="flex flex-col gap-2">
      <Label>{label}</Label>
      <div className="flex items-center gap-2">
        <DatePicker
          aria-label={t("calendar.selectDate", { label })}
          className="min-w-0 flex-1"
          value={draftDate}
          onChange={setDraftDate}
        >
          <DateField.Group fullWidth variant={variant}>
            <DateField.Input>
              {(segment) => <DateField.Segment segment={segment} />}
            </DateField.Input>
            <DateField.Suffix>
              <DatePicker.Trigger aria-label={t("calendar.chooseDate")}>
                <DatePicker.TriggerIndicator />
              </DatePicker.Trigger>
            </DateField.Suffix>
          </DateField.Group>
          <DatePicker.Popover>
            <CalendarPopoverContent label={t("calendar.chooseDate")} />
          </DatePicker.Popover>
        </DatePicker>
        <Button isDisabled={!draftDate} size="sm" variant="outline" onPress={addDraft}>
          <Glyph name="plus" size={14} />
          <span>{tx("tasks.addDate")}</span>
        </Button>
      </div>

      {dates.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {dates.map((date) => (
            <Chip key={date} size="sm" variant="soft">
              <Chip.Label className="tabular-nums">{date}</Chip.Label>
              <button
                aria-label={`${t("common.close")} ${date}`}
                className="text-muted hover:text-foreground ms-1 inline-flex items-center"
                type="button"
                onClick={() => onChange(dates.filter((item) => item !== date))}
              >
                <Glyph name="close" size={12} />
              </button>
            </Chip>
          ))}
        </div>
      )}
    </div>
  );
}
