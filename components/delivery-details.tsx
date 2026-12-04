"use client";

import {
  Alert,
  AlertDialog,
  Button,
  Chip,
  Drawer,
  FieldError,
  Form,
  Input,
  Label,
  ProgressBar,
  Spinner,
  Surface,
  TextArea,
  TextField,
  Tooltip,
  toast,
} from "@heroui/react";
import { EmptyState, Timeline } from "@heroui-pro/react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  DEFAULT_REMINDER_BODY,
  REMINDER_CONTENT_MAX_BYTES,
  reminderContentBytes,
} from "@/lib/contracts";
import { SCHEDULE_TIME_ZONE, type Delivery, type DeliveryAttempt } from "@/lib/types";
import { api, errorMessage, formatTime } from "@/lib/ui";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";
import { DeliveryStatusChip } from "./status-chip";

function outcomeMarkerStatus(outcome: DeliveryAttempt["outcome"]): "success" | "danger" | "warning" | "current" {
  switch (outcome) {
    case "sent":
      return "success";
    case "failed":
      return "danger";
    case "interrupted":
      return "warning";
    case "sending":
      return "current";
  }
}

export function DeliveryDetails({
  delivery,
  displayTimeZone = SCHEDULE_TIME_ZONE,
  onClose,
  onChanged,
}: {
  delivery: Delivery | null;
  displayTimeZone?: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  return (
    <DeliveryDetailsInner
      key={delivery?.id ?? "closed"}
      delivery={delivery}
      displayTimeZone={displayTimeZone}
      onChanged={onChanged}
      onClose={onClose}
    />
  );
}

function DeliveryDetailsInner({
  delivery,
  displayTimeZone,
  onClose,
  onChanged,
}: {
  delivery: Delivery | null;
  displayTimeZone: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { locale, t, tx } = useTranslations();
  const [attempts, setAttempts] = useState<DeliveryAttempt[]>([]);
  const [attemptsLoading, setAttemptsLoading] = useState(Boolean(delivery));
  const [attemptsError, setAttemptsError] = useState("");

  const [editMode, setEditMode] = useState(false);
  const [editTitle, setEditTitle] = useState(delivery?.taskName ?? "");
  const [editBody, setEditBody] = useState(delivery?.description ?? "");
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const loadAttempts = useCallback(
    async (id: string) => {
      setAttemptsLoading(true);
      setAttemptsError("");
      try {
        const res = await api<{ attempts: DeliveryAttempt[] }>(
          `/api/deliveries/${encodeURIComponent(id)}/attempts`,
        );
        setAttempts(res.attempts);
      } catch (err) {
        setAttemptsError(errorMessage(err, locale));
      } finally {
        setAttemptsLoading(false);
      }
    },
    [locale],
  );

  useEffect(() => {
    if (!delivery) return;
    let cancelled = false;
    api<{ attempts: DeliveryAttempt[] }>(
      `/api/deliveries/${encodeURIComponent(delivery.id)}/attempts`,
    )
      .then((res) => {
        if (!cancelled) {
          setAttempts(res.attempts);
          setAttemptsError("");
        }
      })
      .catch((err) => {
        if (!cancelled) setAttemptsError(errorMessage(err, locale));
      })
      .finally(() => {
        if (!cancelled) setAttemptsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [delivery, locale]);

  const byteCount = useMemo(
    () => reminderContentBytes(editTitle, editBody),
    [editTitle, editBody],
  );
  const byteRatio = Math.min(100, Math.round((byteCount / REMINDER_CONTENT_MAX_BYTES) * 100));
  const bytesExceeded = byteCount > REMINDER_CONTENT_MAX_BYTES;

  async function handleRetryNow() {
    if (!delivery) return;
    setBusy(true);
    try {
      await api<{ queued: boolean }>(`/api/deliveries/${encodeURIComponent(delivery.id)}/retry`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      toast.success(t("delivery.retryQueued"));
      onChanged();
      onClose();
    } catch (err) {
      toast.danger(errorMessage(err, locale));
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    if (!delivery) return;
    setBusy(true);
    try {
      await api<{ cancelled: boolean }>(
        `/api/deliveries/${encodeURIComponent(delivery.id)}/cancel`,
        {
          method: "POST",
          body: JSON.stringify({}),
        },
      );
      toast.success(t("delivery.cancelledToast"));
      setConfirmCancel(false);
      onChanged();
      onClose();
    } catch (err) {
      toast.danger(errorMessage(err, locale));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit(event: FormEvent) {
    event.preventDefault();
    if (!delivery || bytesExceeded || !editTitle.trim()) return;
    setBusy(true);
    try {
      await api<{ saved: boolean }>(`/api/deliveries/${encodeURIComponent(delivery.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: editTitle.trim(),
          body: editBody,
          updatedAt: delivery.updatedAt,
        }),
      });
      toast.success(t("delivery.editedToast"));
      setEditMode(false);
      onChanged();
      onClose();
    } catch (err) {
      toast.danger(errorMessage(err, locale));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Drawer.Backdrop
        isOpen={delivery !== null}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <Drawer.Content placement="right">
          <Drawer.Dialog className="rb-drawer-medium rb-drawer-dialog flex h-full flex-col">
            <Drawer.Header>
              <Button
                isIconOnly
                aria-label={t("delivery.closeDetails")}
                className="rb-drawer-close mt-0.5 shrink-0"
                size="sm"
                variant="tertiary"
                onPress={onClose}
              >
                <Glyph name="close" size={15} />
              </Button>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {delivery && <DeliveryStatusChip delivery={delivery} />}
                  {delivery && (
                    <Chip size="sm" variant="soft">
                      <Chip.Label className="tabular-nums">
                        {t("delivery.completedAttempts", { count: delivery.attempts })}
                      </Chip.Label>
                    </Chip>
                  )}
                </div>
                <Drawer.Heading className="text-foreground text-lg font-bold leading-snug break-words">
                  {delivery?.taskName}
                </Drawer.Heading>
              </div>
            </Drawer.Header>

            {delivery && (
              <Drawer.Body className="flex flex-1 flex-col gap-5 overflow-y-auto">
                {delivery.manualOnly && (
                  <Alert status="danger">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Title>{t("delivery.notSent")}</Alert.Title>
                      <Alert.Description>{t("delivery.autoRetryStopped")}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}

                {delivery.lastError && !delivery.manualOnly && (
                  <Alert status="warning">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Title>{t("reminder.detail.lastError")}</Alert.Title>
                      <Alert.Description>{delivery.lastError}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}

                {editMode ? (
                  <Form className="flex flex-col gap-4" onSubmit={handleSaveEdit}>
                    <Surface className="flex flex-col gap-3 rounded-2xl p-4" variant="secondary">
                      <div className="flex items-center justify-between">
                        <span className="text-foreground text-sm font-semibold">
                          {t("delivery.editContent")}
                        </span>
                      </div>

                      <TextField
                        fullWidth
                        isRequired
                        maxLength={80}
                        value={editTitle}
                        onChange={setEditTitle}
                      >
                        <Label>{t("delivery.messageTitle")}</Label>
                        <Input variant="primary" />
                      </TextField>

                      <TextField
                        fullWidth
                        isInvalid={bytesExceeded}
                        maxLength={2000}
                        value={editBody}
                        onChange={setEditBody}
                      >
                        <Label>{t("delivery.messageBody")}</Label>
                        <TextArea rows={3} variant="primary" />
                        {bytesExceeded && (
                          <FieldError>
                            {t("reminder.contentTooLong", { count: REMINDER_CONTENT_MAX_BYTES })}
                          </FieldError>
                        )}
                      </TextField>

                      <ProgressBar
                        aria-label={tx("tasks.byteBudget", {
                          bytes: byteCount,
                          max: REMINDER_CONTENT_MAX_BYTES,
                        })}
                        color={bytesExceeded ? "danger" : byteRatio > 80 ? "warning" : "accent"}
                        size="sm"
                        value={byteRatio}
                      >
                        <span className="text-muted text-xs">
                          {tx("tasks.byteBudget", {
                            bytes: byteCount,
                            max: REMINDER_CONTENT_MAX_BYTES,
                          })}
                        </span>
                        <ProgressBar.Track>
                          <ProgressBar.Fill />
                        </ProgressBar.Track>
                      </ProgressBar>

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <Button size="sm" variant="outline" onPress={() => setEditMode(false)}>
                          {t("common.cancel")}
                        </Button>
                        <Button
                          isDisabled={bytesExceeded || !editTitle.trim()}
                          isPending={busy}
                          size="sm"
                          type="submit"
                          variant="primary"
                        >
                          {t("delivery.saveRetry")}
                        </Button>
                      </div>
                    </Surface>
                  </Form>
                ) : (
                  <Surface className="flex flex-col gap-2 rounded-2xl p-4" variant="secondary">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted text-xs font-medium">
                        {t("delivery.messageBody")}
                      </span>
                      {delivery.status === "pending" && (
                        <Button
                          className="bg-surface"
                          size="sm"
                          variant="outline"
                          onPress={() => setEditMode(true)}
                        >
                          <Glyph name="edit" size={13} />
                          {t("delivery.editContent")}
                        </Button>
                      )}
                    </div>
                    <p className="text-foreground text-sm leading-relaxed whitespace-pre-wrap">
                      {delivery.description || DEFAULT_REMINDER_BODY}
                    </p>
                  </Surface>
                )}

                {/* Timing metadata */}
                <div className="divide-separator divide-y text-sm">
                  <div className="flex items-baseline justify-between gap-4 py-2">
                    <span className="text-muted">{t("delivery.scheduledAt").trim()}</span>
                    <time className="text-foreground font-medium tabular-nums">
                      {formatTime(delivery.occurrenceAt, { timeZone: displayTimeZone }, locale)}
                    </time>
                  </div>
                  {delivery.deliveredAt && (
                    <div className="flex items-baseline justify-between gap-4 py-2">
                      <span className="text-muted">{t("delivery.receivedAt")}</span>
                      <time className="text-foreground font-medium tabular-nums">
                        {formatTime(delivery.deliveredAt, { timeZone: displayTimeZone }, locale)}
                      </time>
                    </div>
                  )}
                  {delivery.status === "pending" && !delivery.manualOnly && (
                    <div className="flex items-baseline justify-between gap-4 py-2">
                      <span className="text-muted">{t("delivery.nextAttempt")}</span>
                      <time className="text-foreground font-medium tabular-nums">
                        {formatTime(delivery.nextAttemptAt, { timeZone: displayTimeZone }, locale)}
                      </time>
                    </div>
                  )}
                  {delivery.expiresAt && (
                    <div className="flex items-baseline justify-between gap-4 py-2">
                      <span className="text-muted">
                        {t("delivery.expires", { time: "" }).replace(/^\s*·\s*/, "").trim()}
                      </span>
                      <time className="text-foreground font-medium tabular-nums">
                        {formatTime(delivery.expiresAt, { timeZone: displayTimeZone }, locale)}
                      </time>
                    </div>
                  )}
                  <div className="flex items-baseline justify-between gap-4 py-2">
                    <span className="text-muted">{t("delivery.updatedAt")}</span>
                    <time className="text-foreground font-medium tabular-nums">
                      {formatTime(delivery.updatedAt, { timeZone: displayTimeZone }, locale)}
                    </time>
                  </div>
                </div>

                {/* Attempt History Timeline */}
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-foreground text-sm font-semibold">
                      {t("delivery.attemptHistory")}
                    </h3>
                    <Tooltip delay={350}>
                      <Button
                        isIconOnly
                        aria-label={t("nav.refresh")}
                        isDisabled={attemptsLoading}
                        size="sm"
                        variant="ghost"
                        onPress={() => void loadAttempts(delivery.id)}
                      >
                        <Glyph name="refresh" size={14} />
                      </Button>
                      <Tooltip.Content>{t("nav.refresh")}</Tooltip.Content>
                    </Tooltip>
                  </div>

                  {attemptsLoading ? (
                    <div className="flex items-center gap-2 py-6 text-xs">
                      <Spinner size="sm" />
                      <span className="text-muted">{t("common.loading")}</span>
                    </div>
                  ) : attemptsError ? (
                    <Alert status="danger">
                      <Alert.Indicator />
                      <Alert.Content>
                        <Alert.Description className="text-xs">{attemptsError}</Alert.Description>
                        <Button
                          className="mt-2"
                          size="sm"
                          variant="outline"
                          onPress={() => void loadAttempts(delivery.id)}
                        >
                          {t("delivery.retryRead")}
                        </Button>
                      </Alert.Content>
                    </Alert>
                  ) : attempts.length === 0 ? (
                    <EmptyState size="sm">
                      <EmptyState.Header>
                        <EmptyState.Media variant="icon">
                          <Glyph name="clock" size={18} />
                        </EmptyState.Media>
                        <EmptyState.Title>{t("delivery.noAttempts")}</EmptyState.Title>
                      </EmptyState.Header>
                    </EmptyState>
                  ) : (
                    <Timeline density="compact" size="sm">
                      {attempts.map((attempt, idx) => {
                        const markerStatus = outcomeMarkerStatus(attempt.outcome);
                        const outcomeLabel =
                          attempt.outcome === "sent"
                            ? tx("deliveries.attemptOutcomeSent")
                            : attempt.outcome === "failed"
                              ? tx("deliveries.attemptOutcomeFailed")
                              : attempt.outcome === "interrupted"
                                ? tx("deliveries.attemptOutcomeInterrupted")
                                : tx("deliveries.attemptOutcomeSending");
                        const durationMs = attempt.finishedAt
                          ? Math.max(0, Date.parse(attempt.finishedAt) - Date.parse(attempt.startedAt))
                          : null;

                        return (
                          <Timeline.Item key={attempt.id} align="start" status={markerStatus}>
                            <Timeline.Marker aria-hidden="true">
                              <Glyph
                                name={
                                  attempt.outcome === "sent"
                                    ? "circleCheck"
                                    : attempt.outcome === "failed"
                                      ? "circleXmark"
                                      : "clock"
                                }
                                size={12}
                              />
                            </Timeline.Marker>
                            <Timeline.Content className="gap-1">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="text-foreground text-xs font-semibold">
                                    #{attempts.length - idx} · {outcomeLabel}
                                  </span>
                                  {durationMs !== null && (
                                    <span className="text-muted text-[11px] tabular-nums">
                                      {tx("deliveries.durationMs", { ms: durationMs })}
                                    </span>
                                  )}
                                </div>
                                <time className="text-muted text-[11px] tabular-nums">
                                  {formatTime(
                                    attempt.startedAt,
                                    { timeZone: displayTimeZone, year: undefined },
                                    locale,
                                  )}
                                </time>
                              </div>
                              {attempt.error && (
                                <p className="text-danger text-xs leading-snug">{attempt.error}</p>
                              )}
                            </Timeline.Content>
                          </Timeline.Item>
                        );
                      })}
                    </Timeline>
                  )}
                </div>
              </Drawer.Body>
            )}

            {delivery && (
              <Drawer.Footer className="flex items-center justify-between gap-2">
                {delivery.status === "pending" ? (
                  <div className="flex w-full items-center justify-between gap-2">
                    <Button
                      isDisabled={busy}
                      size="sm"
                      variant="danger-soft"
                      onPress={() => setConfirmCancel(true)}
                    >
                      <Glyph name="close" size={14} />
                      {t("delivery.cancel")}
                    </Button>
                    <Button
                      isPending={busy}
                      size="sm"
                      variant="primary"
                      onPress={handleRetryNow}
                    >
                      <Glyph name="refresh" size={14} />
                      {t("delivery.retry")}
                    </Button>
                  </div>
                ) : (
                  <Button className="ms-auto" size="sm" variant="outline" onPress={onClose}>
                    {t("common.close")}
                  </Button>
                )}
              </Drawer.Footer>
            )}
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>

      <AlertDialog.Backdrop isOpen={confirmCancel} onOpenChange={setConfirmCancel}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>
                {t("delivery.cancelTitle", { name: delivery?.taskName ?? "" })}
              </AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">
                {t("delivery.cancelDescription")}
              </p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="outline" onPress={() => setConfirmCancel(false)}>
                {t("delivery.keep")}
              </Button>
              <Button isPending={busy} variant="danger" onPress={handleCancel}>
                {t("delivery.cancel")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </>
  );
}
