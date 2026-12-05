"use client";

import { Alert, AlertDialog, Button, Chip, Drawer, Surface, toast } from "@heroui/react";
import { useEffect, useState } from "react";
import { SCHEDULE_TIME_ZONE, type Channel, type Task } from "@/lib/types";
import { api, errorMessage, formatTime, localizeDeliveryDiagnostic } from "@/lib/ui";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";
import { TaskStatusChip } from "./status-chip";

function DetailRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <span className="text-muted shrink-0">{label}</span>
      <span
        className={`text-foreground min-w-0 text-end break-words ${
          mono ? "font-mono text-xs" : "font-medium"
        }`.trim()}
      >
        {value}
      </span>
    </div>
  );
}

export function ReminderDetails({
  task,
  displayTimeZone = SCHEDULE_TIME_ZONE,
  onClose,
  onEdit,
  onDuplicate,
  onChanged,
}: {
  task: Task | null;
  displayTimeZone?: string;
  onClose: () => void;
  onEdit: (task: Task) => void;
  onDuplicate: (task: Task) => void;
  onChanged: () => void;
}) {
  const { locale, t } = useTranslations();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmKind, setConfirmKind] = useState<"archive" | "delete" | null>(null);

  useEffect(() => {
    if (!task) return;
    let cancelled = false;
    api<{ channels: Channel[] }>("/api/channels")
      .then((res) => {
        if (!cancelled) setChannels(res.channels);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [task]);

  const channel = task
    ? task.deviceId === "default"
      ? channels.find((c) => c.isDefault) ?? channels[0]
      : channels.find((c) => c.id === task.deviceId) ?? channels[0]
    : undefined;

  async function toggleStatus(nextStatus: "active" | "paused") {
    if (!task) return;
    setBusyAction(nextStatus);
    try {
      await api<{ task: Task }>(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus, revision: task.revision }),
      });
      toast.success(
        nextStatus === "paused"
          ? t("taskStatus.pausedToast")
          : task.status === "archived"
            ? t("taskStatus.restored")
            : t("taskStatus.resumedToast"),
      );
      onChanged();
      onClose();
    } catch (err) {
      toast.danger(errorMessage(err, locale));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleArchive() {
    if (!task) return;
    setBusyAction("archive");
    try {
      await api<{ archived: boolean }>(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: "DELETE",
        headers: { "if-match": String(task.revision) },
      });
      toast.success(t("taskStatus.archivedToast"));
      setConfirmKind(null);
      onChanged();
      onClose();
    } catch (err) {
      toast.danger(errorMessage(err, locale));
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePermanentDelete() {
    if (!task) return;
    setBusyAction("delete");
    try {
      await api<{ deleted: boolean }>(`/api/tasks/${encodeURIComponent(task.id)}?permanent=1`, {
        method: "DELETE",
        headers: { "if-match": String(task.revision) },
      });
      toast.success(t("taskStatus.deleted"));
      setConfirmKind(null);
      onChanged();
      onClose();
    } catch (err) {
      toast.danger(errorMessage(err, locale));
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <>
      <Drawer.Backdrop
        isOpen={task !== null}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <Drawer.Content placement="right">
          <Drawer.Dialog className="rb-drawer-medium rb-drawer-dialog flex h-full flex-col">
            <Drawer.Header>
              <Button
                isIconOnly
                aria-label={t("reminder.detail.close")}
                className="rb-drawer-close shrink-0"
                size="sm"
                variant="ghost"
                onPress={onClose}
              >
                <Glyph name="close" size={15} />
              </Button>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {task && <TaskStatusChip status={task.status} />}
                  {task && (
                    <Chip size="sm" variant="soft">
                      <Chip.Label>{t(`preset.${task.preset}`)}</Chip.Label>
                    </Chip>
                  )}
                </div>
                <Drawer.Heading className="text-foreground text-lg font-bold leading-snug break-words">
                  {task?.name}
                </Drawer.Heading>
              </div>
            </Drawer.Header>

            {task && (
              <Drawer.Body className="flex flex-1 flex-col gap-5 overflow-y-auto">
                {task.lastError && (
                  <Alert status="danger">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Title>{t("reminder.detail.lastError")}</Alert.Title>
                      <Alert.Description>{localizeDeliveryDiagnostic(task.lastError, locale)}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}

                {/* Delivery counters strip */}
                <div className="grid grid-cols-3 gap-2.5">
                  <Surface className="rounded-xl p-3" variant="secondary">
                    <div className="text-muted text-xs">{t("reminder.detail.sentCount")}</div>
                    <div className="text-foreground mt-1 text-lg font-bold tabular-nums">
                      {task.sentCount}
                    </div>
                  </Surface>
                  <Surface className="rounded-xl p-3" variant="secondary">
                    <div className="text-muted text-xs">{t("reminder.detail.queuedCount")}</div>
                    <div className="text-foreground mt-1 text-lg font-bold tabular-nums">
                      {task.queuedCount}
                    </div>
                  </Surface>
                  <Surface className="rounded-xl p-3" variant="secondary">
                    <div className="text-muted text-xs">{t("reminder.detail.pendingCount")}</div>
                    <div className="text-foreground mt-1 text-lg font-bold tabular-nums">
                      {task.pendingCount}
                    </div>
                  </Surface>
                </div>

                {/* Body */}
                <Surface className="rounded-2xl p-4" variant="secondary">
                  <div className="text-muted mb-1.5 text-xs font-medium">
                    {t("reminder.detail.description")}
                  </div>
                  <p className="text-foreground break-words text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {task.description || t("reminder.detail.defaultContent")}
                  </p>
                </Surface>

                {/* Schedule Section */}
                <div>
                  <h3 className="text-foreground mb-1 text-sm font-semibold">
                    {t("reminder.detail.schedule")}
                  </h3>
                  <div className="divide-separator divide-y">
                    <DetailRow
                      label={t("reminder.detail.startsAt")}
                      value={formatTime(task.startsAt, { timeZone: displayTimeZone }, locale)}
                    />
                    <DetailRow
                      label={t("reminder.detail.nextRunAt")}
                      value={
                        task.nextRunAt
                          ? formatTime(task.nextRunAt, { timeZone: displayTimeZone }, locale)
                          : t("common.noSchedule")
                      }
                    />
                    <DetailRow
                      label={t("reminder.detail.lastRunAt")}
                      value={
                        task.lastRunAt
                          ? formatTime(task.lastRunAt, { timeZone: displayTimeZone }, locale)
                          : t("reminder.detail.noValue")
                      }
                    />
                    <DetailRow label={t("reminder.detail.cron")} mono value={task.cron} />
                    <DetailRow label={t("reminder.detail.timeZone")} value={task.timeZone} />
                    <DetailRow
                      label={t("reminder.detail.repeatCount")}
                      value={
                        task.repeatCount !== null
                          ? String(task.repeatCount)
                          : t("reminder.detail.unlimited")
                      }
                    />
                    <DetailRow
                      label={t("reminder.detail.endDate")}
                      value={task.endDate ?? t("reminder.detail.noEndDate")}
                    />
                    {task.maxLatenessMinutes !== null && (
                      <DetailRow
                        label={t("reminder.detail.maxLateness")}
                        value={`${task.maxLatenessMinutes} min`}
                      />
                    )}
                    {task.skipDates.length > 0 && (
                      <DetailRow
                        label={t("reminder.detail.skipDates")}
                        value={task.skipDates.join(", ")}
                      />
                    )}
                    {task.includeDates.length > 0 && (
                      <DetailRow
                        label={t("reminder.detail.includeDates")}
                        value={task.includeDates.join(", ")}
                      />
                    )}
                  </div>
                </div>

                {/* Notifications Section */}
                <div>
                  <h3 className="text-foreground mb-1 text-sm font-semibold">
                    {t("reminder.detail.notifications")}
                  </h3>
                  <div className="divide-separator divide-y">
                    <DetailRow
                      label={t("reminder.detail.channel")}
                      value={channel ? channel.name : t("reminder.detail.defaultChannel")}
                    />
                    {channel && (
                      <DetailRow
                        label={t("reminder.detail.channelType")}
                        value={channel.type === "bark" ? "Bark" : "Ntfy"}
                      />
                    )}
                    {task.notification?.group && (
                      <DetailRow label={t("reminder.detail.group")} value={task.notification.group} />
                    )}
                    {task.notification?.sound && (
                      <DetailRow label={t("reminder.detail.sound")} value={task.notification.sound} />
                    )}
                    {task.notification?.icon && (
                      <DetailRow label={t("reminder.detail.icon")} mono value={task.notification.icon} />
                    )}
                  </div>
                </div>

                {/* Metadata Section */}
                <div>
                  <h3 className="text-foreground mb-1 text-sm font-semibold">
                    {t("reminder.detail.metadata")}
                  </h3>
                  <div className="divide-separator divide-y">
                    <DetailRow label={t("reminder.detail.id")} mono value={task.id} />
                    <DetailRow label={t("reminder.detail.revision")} value={String(task.revision)} />
                    <DetailRow
                      label={t("reminder.detail.createdAt")}
                      value={formatTime(task.createdAt, { timeZone: displayTimeZone }, locale)}
                    />
                    <DetailRow
                      label={t("reminder.detail.updatedAt")}
                      value={formatTime(task.updatedAt, { timeZone: displayTimeZone }, locale)}
                    />
                  </div>
                </div>
              </Drawer.Body>
            )}

            {task && (
              <Drawer.Footer className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {task.status === "archived" ? (
                    <>
                      <Button
                        isPending={busyAction === "active"}
                        size="sm"
                        variant="outline"
                        onPress={() => toggleStatus("active")}
                      >
                        <Glyph name="play" size={14} />
                        {t("taskStatus.restore")}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger-soft"
                        onPress={() => setConfirmKind("delete")}
                      >
                        <Glyph name="trash" size={14} />
                        {t("taskStatus.delete")}
                      </Button>
                    </>
                  ) : (
                    <>
                      {task.status === "active" && (
                        <Button
                          isPending={busyAction === "paused"}
                          size="sm"
                          variant="outline"
                          onPress={() => toggleStatus("paused")}
                        >
                          <Glyph name="pause" size={14} />
                          {t("taskStatus.pause")}
                        </Button>
                      )}
                      {task.status === "paused" && (
                        <Button
                          isPending={busyAction === "active"}
                          size="sm"
                          variant="outline"
                          onPress={() => toggleStatus("active")}
                        >
                          <Glyph name="play" size={14} />
                          {t("taskStatus.resume")}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="danger-soft"
                        onPress={() => setConfirmKind("archive")}
                      >
                        <Glyph name="archive" size={14} />
                        {t("taskStatus.archive")}
                      </Button>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onPress={() => {
                      onClose();
                      onDuplicate(task);
                    }}
                  >
                    <Glyph name="copy" size={14} />
                    {t("reminder.duplicate")}
                  </Button>
                  {task.status !== "archived" && (
                    <Button
                      size="sm"
                      variant="primary"
                      onPress={() => {
                        onClose();
                        onEdit(task);
                      }}
                    >
                      <Glyph name="edit" size={14} />
                      {t("reminder.detail.edit")}
                    </Button>
                  )}
                </div>
              </Drawer.Footer>
            )}
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>

      <AlertDialog.Backdrop
        isOpen={confirmKind !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmKind(null);
        }}
      >
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status={confirmKind === "delete" ? "danger" : "warning"} />
              <AlertDialog.Heading>
                {confirmKind === "delete"
                  ? t("taskStatus.deleteTitle", { name: task?.name ?? "" })
                  : t("taskStatus.archiveTitle", { name: task?.name ?? "" })}
              </AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">
                {confirmKind === "delete"
                  ? t("taskStatus.deleteDescription")
                  : t("taskStatus.archiveDescription")}
              </p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="outline" onPress={() => setConfirmKind(null)}>
                {t("common.cancel")}
              </Button>
              <Button
                isPending={busyAction !== null}
                variant={confirmKind === "delete" ? "danger" : "primary"}
                onPress={confirmKind === "delete" ? handlePermanentDelete : handleArchive}
              >
                {confirmKind === "delete" ? t("taskStatus.delete") : t("taskStatus.archiveConfirm")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </>
  );
}
