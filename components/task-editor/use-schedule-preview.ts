import { useEffect, useState } from "react";
import type { TaskInput } from "@/lib/types";
import { api, errorMessage } from "@/lib/ui";
import { useTranslations } from "../locale-provider";

export interface SchedulePreviewState {
  dates: string[];
  error: string;
  loading: boolean;
}

export function useSchedulePreview(
  payload: TaskInput | null,
  isOpen: boolean,
  taskId?: string,
  validationError = "",
): SchedulePreviewState {
  const { locale, t } = useTranslations();
  const [dates, setDates] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const inputValid = Boolean(payload && payload.cron && payload.cron.length >= 9);

  useEffect(() => {
    if (!isOpen || !inputValid || !payload || validationError) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const response = await api<{ dates: string[] }>("/api/tasks/preview", {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({ ...payload, ...(taskId ? { taskId } : {}) }),
        });
        setDates(response.dates);
      } catch (error) {
        if (controller.signal.aborted) return;
        setDates([]);
        setError(errorMessage(error, locale));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [payload, taskId, isOpen, locale, inputValid, validationError]);

  return {
    dates: inputValid ? dates : [],
    error: validationError || (inputValid ? error : t("reminder.noValidStart")),
    loading: validationError ? false : loading,
  };
}
