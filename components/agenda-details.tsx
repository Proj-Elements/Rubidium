"use client";

import { Alert, Button, Chip, Drawer, Spinner } from "@heroui/react";
import { EmptyState, ListView } from "@heroui-pro/react";
import { useEffect, useState } from "react";
import { SCHEDULE_TIME_ZONE } from "@/lib/types";
import { api, clockTime, errorMessage, formatTime } from "@/lib/ui";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";

interface UpcomingItem {
  taskId: string;
  occurrenceAt: string;
  name: string;
}

interface UpcomingResponse {
  items: UpcomingItem[];
  total: number;
  next: { taskId: string; occurrenceAt: string } | null;
}

type CursorEntry = { after: string; task: string } | null;

export function AgendaDetails({
  isOpen,
  selectedDate,
  displayTimeZone = SCHEDULE_TIME_ZONE,
  onClose,
  onSelectTask,
}: {
  isOpen: boolean;
  selectedDate: string | null;
  displayTimeZone?: string;
  onClose: () => void;
  onSelectTask: (taskId: string) => void;
}) {
  const { locale, t } = useTranslations();
  const scopeKey = `${isOpen}:${selectedDate ?? "all"}`;
  const [cursorState, setCursorState] = useState<{ scope: string; history: CursorEntry[] }>({
    scope: scopeKey,
    history: [null],
  });

  const cursorHistory = cursorState.scope === scopeKey ? cursorState.history : [null];
  const currentCursor = cursorHistory[cursorHistory.length - 1] ?? null;
  const pageNumber = cursorHistory.length;

  const requestKey = `${scopeKey}:${currentCursor ? `${currentCursor.after}:${currentCursor.task}` : "first"}`;
  const [fetchState, setFetchState] = useState<{
    key: string;
    data: UpcomingResponse | null;
    error: string;
  }>({ key: "", data: null, error: "" });

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (selectedDate) params.set("date", selectedDate);
    if (currentCursor) {
      params.set("after", currentCursor.after);
      params.set("task", currentCursor.task);
    }
    const qs = params.toString();
    api<UpcomingResponse>(`/api/upcoming${qs ? `?${qs}` : ""}`, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setFetchState({ key: requestKey, data: res, error: "" });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setFetchState({ key: requestKey, data: null, error: errorMessage(err, locale) });
        }
      });
    return () => controller.abort();
  }, [isOpen, selectedDate, currentCursor, locale, requestKey]);

  const loading = isOpen && fetchState.key !== requestKey;
  const data = fetchState.key === requestKey ? fetchState.data : null;
  const error = fetchState.key === requestKey ? fetchState.error : "";

  return (
    <Drawer.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Drawer.Content placement="right">
        <Drawer.Dialog className="rb-drawer-medium flex h-full flex-col p-0">
          <Drawer.Header className="border-border shrink-0 flex-row items-start justify-start gap-3 border-b px-6 py-4">
            <Button
              isIconOnly
              aria-label={t("agenda.close")}
              className="-ms-1 mt-0.5 shrink-0"
              size="sm"
              variant="tertiary"
              onPress={onClose}
            >
              <Glyph name="close" size={16} />
            </Button>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Drawer.Heading className="text-foreground text-base font-bold">
                {selectedDate ? t("agenda.dayTitle", { date: selectedDate }) : t("agenda.weekTitle")}
              </Drawer.Heading>
              <span className="text-muted text-xs">
                {data
                  ? t("agenda.totalPages", { count: data.total, page: pageNumber })
                  : t("overview.timeZone", { zone: displayTimeZone })}
              </span>
            </div>
          </Drawer.Header>

          <Drawer.Body className="flex-1 overflow-y-auto px-6 py-4">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm">
                <Spinner size="sm" />
                <span className="text-muted">{t("agenda.loading")}</span>
              </div>
            ) : error ? (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{error}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : !data || data.items.length === 0 ? (
              <EmptyState size="sm">
                <EmptyState.Header>
                  <EmptyState.Media variant="icon">
                    <Glyph name="calendar" size={20} />
                  </EmptyState.Media>
                  <EmptyState.Title>{t("agenda.empty")}</EmptyState.Title>
                </EmptyState.Header>
              </EmptyState>
            ) : (
              <ListView
                aria-label={t("agenda.items")}
                items={data.items.map((item, idx) => ({
                  ...item,
                  rowId: `${item.taskId}-${item.occurrenceAt}-${idx}`,
                }))}
                selectionMode="none"
                variant="secondary"
                onAction={(key) => {
                  const found = data.items.find(
                    (item, idx) => `${item.taskId}-${item.occurrenceAt}-${idx}` === String(key),
                  );
                  if (found) onSelectTask(found.taskId);
                }}
              >
                {(item) => (
                  <ListView.Item id={item.rowId} textValue={item.name}>
                    <ListView.ItemContent>
                      <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                        <div className="min-w-0">
                          <ListView.Title>{item.name}</ListView.Title>
                          <ListView.Description>
                            {formatTime(
                              item.occurrenceAt,
                              { timeZone: displayTimeZone, year: undefined },
                              locale,
                            )}
                          </ListView.Description>
                        </div>
                        <Chip size="sm" variant="soft">
                          <Chip.Label className="tabular-nums">
                            {clockTime(item.occurrenceAt, displayTimeZone, locale)}
                          </Chip.Label>
                        </Chip>
                      </div>
                    </ListView.ItemContent>
                  </ListView.Item>
                )}
              </ListView>
            )}
          </Drawer.Body>

          <Drawer.Footer className="border-border flex items-center justify-between gap-2 border-t px-6 py-4">
            <div className="flex items-center gap-2">
              <Button
                isDisabled={cursorHistory.length <= 1 || loading}
                size="sm"
                variant="outline"
                onPress={() =>
                  setCursorState({
                    scope: scopeKey,
                    history: cursorHistory.slice(0, -1),
                  })
                }
              >
                <Glyph name="chevronLeft" size={14} />
                {t("records.previous")}
              </Button>
              <Button
                isDisabled={!data?.next || loading}
                size="sm"
                variant="outline"
                onPress={() => {
                  if (!data?.next) return;
                  setCursorState({
                    scope: scopeKey,
                    history: [
                      ...cursorHistory,
                      { after: data.next.occurrenceAt, task: data.next.taskId },
                    ],
                  });
                }}
              >
                {t("records.next")}
                <Glyph name="chevronRight" size={14} />
              </Button>
            </div>
            <Button size="sm" variant="ghost" onPress={onClose}>
              {t("agenda.close")}
            </Button>
          </Drawer.Footer>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}
