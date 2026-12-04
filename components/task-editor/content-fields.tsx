import { FieldError, Input, Label, ProgressBar, TextArea, TextField } from "@heroui/react";
import { DEFAULT_REMINDER_BODY, REMINDER_CONTENT_MAX_BYTES } from "@/lib/contracts";
import { useTranslations } from "../locale-provider";
import type { DraftFieldsProps } from "./field-props";

export function ContentFields({ draft, onChange, byteCount }: DraftFieldsProps & { byteCount: number }) {
  const { t, tx } = useTranslations();
  const bytesExceeded = byteCount > REMINDER_CONTENT_MAX_BYTES;
  const byteRatio = Math.min(100, Math.round((byteCount / REMINDER_CONTENT_MAX_BYTES) * 100));

  return (
    <>
      <TextField
        fullWidth
        isRequired
        maxLength={80}
        name="name"
        value={draft.name}
        onChange={(name) => onChange({ name })}
      >
        <Label>{t("reminder.name")}</Label>
        <Input autoFocus placeholder={t("reminder.namePlaceholder")} variant="secondary" />
      </TextField>

      <div className="flex flex-col gap-2">
        <TextField
          fullWidth
          isInvalid={bytesExceeded}
          maxLength={2000}
          name="description"
          value={draft.description}
          onChange={(description) => onChange({ description })}
        >
          <Label>{t("reminder.content")}</Label>
          <TextArea
            placeholder={t("reminder.contentPlaceholderWithDefault", { body: DEFAULT_REMINDER_BODY })}
            rows={3}
            variant="secondary"
          />
          {bytesExceeded && (
            <FieldError>
              {t("reminder.contentTooLong", { count: REMINDER_CONTENT_MAX_BYTES })}
            </FieldError>
          )}
        </TextField>

        <ProgressBar
          aria-label={tx("tasks.byteBudget", { bytes: byteCount, max: REMINDER_CONTENT_MAX_BYTES })}
          color={bytesExceeded ? "danger" : byteRatio > 80 ? "warning" : "accent"}
          size="sm"
          value={byteRatio}
        >
          <div className="flex items-center justify-between">
            <span className="text-muted text-xs">
              {tx("tasks.byteBudget", { bytes: byteCount, max: REMINDER_CONTENT_MAX_BYTES })}
            </span>
          </div>
          <ProgressBar.Track className="h-1">
            <ProgressBar.Fill />
          </ProgressBar.Track>
        </ProgressBar>
      </div>
    </>
  );
}
