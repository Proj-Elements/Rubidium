"use client";

import { DataGrid, ListView, type DataGridColumn } from "@heroui-pro/react";
import { Button, Dropdown, Label, Separator } from "@heroui/react";
import { useCallback, useMemo } from "react";
import type { Selection } from "react-aria-components/Table";
import { Glyph } from "@/components/icons";
import { useTranslations } from "@/components/locale-provider";
import { TaskStatusChip } from "@/components/status-chip";
import { useWorkspace } from "@/components/workspace-context";
import type { Task } from "@/lib/types";
import { formatTime, localizeDeliveryDiagnostic } from "@/lib/ui";
import type { TaskConfirmation } from "./use-task-actions";

export function TaskCollection({ tasks, selectedKeys, onSelectionChange, displayTimeZone, busy, onStatus, onConfirm }: {
  tasks: Task[];
  selectedKeys: Selection;
  onSelectionChange: (keys: Selection) => void;
  displayTimeZone: string;
  busy: boolean;
  onStatus: (task: Task, status: "active" | "paused") => Promise<void>;
  onConfirm: (action: TaskConfirmation) => void;
}) {
  const { locale, t, tx } = useTranslations();
  const { openReminderDetails, openEditReminder, openDuplicateReminder } = useWorkspace();
  const renderRowMenu = useCallback((task: Task) => (
    <Dropdown>
      <Button isIconOnly isDisabled={busy} aria-label={t("taskStatus.moreNamed", { name: task.name })} size="sm" variant="ghost">
        <Glyph name="ellipsisVertical" size={16} />
      </Button>
      <Dropdown.Popover className="min-w-[180px]" placement="bottom end">
        <Dropdown.Menu onAction={(key) => {
          if (key === "view") openReminderDetails(task);
          else if (key === "edit") openEditReminder(task);
          else if (key === "duplicate") openDuplicateReminder(task);
          else if (key === "pause") void onStatus(task, "paused");
          else if (key === "resume") void onStatus(task, "active");
          else if (key === "archive") onConfirm({ kind: "archive-one", task });
          else if (key === "delete") onConfirm({ kind: "delete-one", task });
        }}>
          <Dropdown.Item id="view" textValue={tx("overview.viewDetails")}>
            <Glyph name="info" size={15} className="text-muted" />
            <Label>{tx("overview.viewDetails")}</Label>
          </Dropdown.Item>
          {task.status !== "archived" && (
            <Dropdown.Item id="edit" textValue={t("reminder.edit")}>
              <Glyph name="edit" size={15} className="text-muted" />
              <Label>{t("reminder.edit")}</Label>
            </Dropdown.Item>
          )}
          <Dropdown.Item id="duplicate" textValue={t("taskStatus.copy")}>
            <Glyph name="copy" size={15} className="text-muted" />
            <Label>{t("taskStatus.copy")}</Label>
          </Dropdown.Item>
          {task.status === "active" && (
            <Dropdown.Item id="pause" textValue={t("taskStatus.pause")}>
              <Glyph name="pause" size={15} className="text-muted" />
              <Label>{t("taskStatus.pause")}</Label>
            </Dropdown.Item>
          )}
          {(task.status === "paused" || task.status === "archived") && (
            <Dropdown.Item id="resume" textValue={t(task.status === "archived" ? "taskStatus.restore" : "taskStatus.resume")}>
              <Glyph name="play" size={15} className="text-muted" />
              <Label>{t(task.status === "archived" ? "taskStatus.restore" : "taskStatus.resume")}</Label>
            </Dropdown.Item>
          )}
          <Separator />
          {task.status !== "archived" ? (
            <Dropdown.Item id="archive" textValue={t("taskStatus.archive")} variant="danger">
              <Glyph name="archive" size={15} className="text-danger" />
              <Label>{t("taskStatus.archive")}</Label>
            </Dropdown.Item>
          ) : (
            <Dropdown.Item id="delete" textValue={t("taskStatus.delete")} variant="danger">
              <Glyph name="trash" size={15} className="text-danger" />
              <Label>{t("taskStatus.delete")}</Label>
            </Dropdown.Item>
          )}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  ), [busy, onConfirm, onStatus, openDuplicateReminder, openEditReminder, openReminderDetails, t, tx]);

  const columns = useMemo<DataGridColumn<Task>[]>(() => [
    {
      id: "name", header: t("taskStatus.tableName"), isRowHeader: true, minWidth: 230,
      cell: (task) => (
        <div className="flex min-w-0 flex-col gap-0.5 py-0.5">
          <button className="text-foreground hover:text-accent truncate text-start text-sm font-semibold" type="button" onClick={() => openReminderDetails(task)}>
            {task.name}
          </button>
          {task.description && <span className="text-muted truncate text-xs">{task.description}</span>}
          {task.lastError && <span className="text-danger truncate text-[11px]">{localizeDeliveryDiagnostic(task.lastError, locale)}</span>}
        </div>
      ),
    },
    {
      id: "schedule", header: tx("tasks.scheduleSummary"), minWidth: 165,
      cell: (task) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-1.5">
            <span className="text-foreground text-xs font-medium">{t(`preset.${task.preset}`)}</span>
            {task.preset === "custom" && <code className="text-muted font-mono text-[11px]">{task.cron}</code>}
          </div>
          <span className="text-muted text-[11px]">{task.timeZone}</span>
        </div>
      ),
    },
    {
      id: "nextRunAt", header: t("taskStatus.nextRun"), minWidth: 185,
      cell: (task) => (
        <div className="flex flex-col gap-0.5">
          <span className="text-foreground text-xs font-medium tabular-nums">
            {task.nextRunAt ? formatTime(task.nextRunAt, { timeZone: displayTimeZone }, locale)
              : t(task.status === "paused" ? "taskStatus.resumeAfterPause" : "common.noSchedule")}
          </span>
          {task.endDate && <span className="text-muted text-[11px] tabular-nums">{t("taskStatus.endsAt", { date: task.endDate }).replace(/^\s*·\s*/, "")}</span>}
        </div>
      ),
    },
    {
      id: "counts", header: t("taskStatus.deliveryCount"), minWidth: 135,
      cell: (task) => (
        <div className="flex flex-col gap-0.5 text-xs tabular-nums">
          <span className="text-foreground font-medium">{t("taskStatus.sentCount", { count: task.sentCount })}</span>
          <span className="text-muted text-[11px]">
            {task.repeatCount !== null ? t("taskStatus.queuedOf", { queued: task.queuedCount, total: task.repeatCount })
              : t("taskStatus.queuedCount", { queued: task.queuedCount })}
            {task.pendingCount > 0 ? ` · ${t("taskStatus.pendingCount", { count: task.pendingCount })}` : ""}
          </span>
        </div>
      ),
    },
    { id: "status", header: t("taskStatus.status"), minWidth: 115, cell: (task) => <TaskStatusChip status={task.status} /> },
    { id: "actions", header: "", align: "end", width: 64, cell: renderRowMenu },
  ], [displayTimeZone, locale, openReminderDetails, renderRowMenu, t, tx]);

  return (
    <>
      <div className="hidden md:block">
        <DataGrid aria-label={t("taskStatus.reminderList")} columns={columns} data={tasks} getRowId={(task) => task.id}
          selectedKeys={selectedKeys} selectionMode="multiple" showSelectionCheckboxes variant="primary" onSelectionChange={onSelectionChange} />
      </div>
      <div className="md:hidden">
        <ListView aria-label={t("taskStatus.reminderList")} items={tasks} selectedKeys={selectedKeys} selectionMode="multiple" variant="primary" onSelectionChange={onSelectionChange}>
          {(task) => (
            <ListView.Item id={task.id} textValue={task.name}>
              <ListView.ItemContent>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <button className="text-foreground truncate text-start text-sm font-semibold" type="button" onClick={() => openReminderDetails(task)}>{task.name}</button>
                    <TaskStatusChip status={task.status} />
                  </div>
                  <ListView.Description>
                    {task.nextRunAt ? formatTime(task.nextRunAt, { timeZone: displayTimeZone }, locale) : t("common.noSchedule")}
                  </ListView.Description>
                </div>
              </ListView.ItemContent>
              <ListView.ItemAction>{renderRowMenu(task)}</ListView.ItemAction>
            </ListView.Item>
          )}
        </ListView>
      </div>
    </>
  );
}
