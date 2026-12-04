"use client";

import type { DataGridColumn } from "@heroui-pro/react";
import type { Selection } from "react-aria-components/Table";
import {
  Alert,
  AlertDialog,
  Button,
  Card,
  Chip,
  Dropdown,
  Label,
  ListBox,
  SearchField,
  Select,
  Separator,
  Skeleton,
  Tooltip,
  toast,
} from "@heroui/react";
import { ActionBar, DataGrid, EmptyState, ListView, Segment } from "@heroui-pro/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Glyph } from "@/components/icons";
import { useTranslations } from "@/components/locale-provider";
import { PaginationBar } from "@/components/pagination-bar";
import { TaskStatusChip } from "@/components/status-chip";
import { useResource } from "@/components/use-resource";
import { useWorkspace } from "@/components/workspace-context";
import { SCHEDULE_TIME_ZONE, type AppSettings, type Task, type TaskStatus } from "@/lib/types";
import { api, errorMessage, formatTime } from "@/lib/ui";

const PAGE_SIZE = 12;
type StatusFilter = "all" | TaskStatus;

function TasksPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale, t, tx } = useTranslations();
  const { openDuplicateReminder, openEditReminder, openNewReminder, openReminderDetails, notifyChange } =
    useWorkspace();

  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const initialStatus = (searchParams.get("status") as StatusFilter) || "all";
  const initialQ = searchParams.get("q") ?? "";

  const [page, setPage] = useState(initialPage);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(
    ["all", "active", "paused", "completed", "archived"].includes(initialStatus)
      ? initialStatus
      : "all",
  );
  const [searchInput, setSearchInput] = useState(initialQ);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQ);
  const queryResetMounted = useRef(false);
  const [selectionState, setSelectionState] = useState<{ scope: string; keys: Selection }>({
    scope: "",
    keys: new Set(),
  });
  const [displayTimeZone, setDisplayTimeZone] = useState(SCHEDULE_TIME_ZONE);
  const [busy, setBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    | { kind: "archive-one"; task: Task }
    | { kind: "delete-one"; task: Task }
    | { kind: "archive-bulk"; tasks: Task[] }
    | { kind: "delete-bulk"; tasks: Task[] }
    | null
  >(null);

  useEffect(() => {
    if (!queryResetMounted.current) {
      queryResetMounted.current = true;
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (page > 1) params.set("page", String(page));
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (debouncedQuery) params.set("q", debouncedQuery);
    const qs = params.toString();
    router.replace(qs ? `/tasks?${qs}` : "/tasks", { scroll: false });
  }, [page, statusFilter, debouncedQuery, router]);

  useEffect(() => {
    let cancelled = false;
    api<{ settings: AppSettings }>("/api/settings")
      .then((res) => {
        if (!cancelled && res.settings.displayTimeZone) {
          setDisplayTimeZone(res.settings.displayTimeZone);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const queryUrl = useMemo(() => {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(PAGE_SIZE),
    });
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (debouncedQuery) params.set("q", debouncedQuery);
    return `/api/tasks?${params.toString()}`;
  }, [page, statusFilter, debouncedQuery]);

  const { data, error, isLoading, refresh } = useResource<{
    tasks: Task[];
    total: number;
    page: number;
    pageSize: number;
  }>(queryUrl, 5000, true);

  const tasks = useMemo(() => data?.tasks ?? [], [data?.tasks]);

  const selectedKeys = useMemo<Selection>(
    () => (selectionState.scope === queryUrl ? selectionState.keys : new Set()),
    [selectionState, queryUrl],
  );
  const setSelectedKeys = useCallback(
    (keys: Selection) => setSelectionState({ scope: queryUrl, keys }),
    [queryUrl],
  );

  const selectedTasks = useMemo(() => {
    if (selectedKeys === "all") return tasks;
    const set = selectedKeys as Set<string>;
    return tasks.filter((task) => set.has(task.id));
  }, [selectedKeys, tasks]);

  const selectedCount = selectedTasks.length;
  const hasPausedOrArchivedSelected = selectedTasks.some(
    (task) => task.status === "paused" || task.status === "archived",
  );
  const hasActiveSelected = selectedTasks.some((task) => task.status === "active");
  const nonArchivedSelected = selectedTasks.filter((task) => task.status !== "archived");
  const archivedSelected = selectedTasks.filter((task) => task.status === "archived");

  const hasFilters = statusFilter !== "all" || Boolean(debouncedQuery);

  const handleRowStatus = useCallback(
    async (task: Task, nextStatus: "active" | "paused") => {
      setBusy(true);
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
        notifyChange();
        await refresh();
      } catch (err) {
        toast.danger(errorMessage(err, locale));
      } finally {
        setBusy(false);
      }
    },
    [locale, notifyChange, refresh, t],
  );

  const handleBulkStatus = useCallback(
    async (targets: Task[], nextStatus: "active" | "paused" | "archived") => {
      if (!targets.length) return;
      setBusy(true);
      try {
        const response = await api<{ results: Array<{ id: string; success: boolean; error?: string }> }>(
          "/api/tasks",
          {
            method: "PATCH",
            body: JSON.stringify({
              status: nextStatus,
              items: targets.map((task) => ({ id: task.id, revision: task.revision })),
            }),
          },
        );
        const targetIds = new Set(targets.map((task) => task.id));
        if (response.results.length !== targetIds.size || response.results.some((result) => !targetIds.has(result.id))) {
          throw new Error(t("errors.invalidPayload"));
        }
        const failed = response.results.filter((result) => !result.success);
        if (failed.length > 0) {
          toast.warning(t("taskStatus.bulkStatusPartial", { success: response.results.length - failed.length, failed: failed.length }));
        } else {
          toast.success(t("taskStatus.bulkDone"));
        }
        setSelectedKeys(new Set(failed.map((result) => result.id)));
        notifyChange();
        await refresh();
      } catch (err) {
        toast.danger(errorMessage(err, locale));
      } finally {
        setBusy(false);
        setConfirmAction(null);
      }
    },
    [locale, notifyChange, refresh, setSelectedKeys, t],
  );

  const handleBulkDelete = useCallback(
    async (targets: Task[]) => {
      if (!targets.length) return;
      setBusy(true);
      try {
        const res = await api<{ results: Array<{ id: string; success: boolean; error?: string }> }>(
          "/api/tasks",
          {
            method: "DELETE",
            body: JSON.stringify({
              items: targets.map((task) => ({ id: task.id, revision: task.revision })),
            }),
          },
        );
        const successCount = res.results.filter((r) => r.success).length;
        const failedCount = res.results.length - successCount;
        if (failedCount > 0) {
          toast.warning(
            t("taskStatus.bulkDeletedPartial", { success: successCount, failed: failedCount }),
          );
        } else {
          toast.success(t("taskStatus.bulkDeleted", { count: successCount }));
        }
        setSelectedKeys(new Set());
        notifyChange();
        await refresh();
      } catch (err) {
        toast.danger(errorMessage(err, locale));
      } finally {
        setBusy(false);
        setConfirmAction(null);
      }
    },
    [locale, notifyChange, refresh, setSelectedKeys, t],
  );

  const handleSingleArchive = useCallback(
    async (task: Task) => {
      setBusy(true);
      try {
        await api<{ archived: boolean }>(`/api/tasks/${encodeURIComponent(task.id)}`, {
          method: "DELETE",
          headers: { "if-match": String(task.revision) },
        });
        toast.success(t("taskStatus.archivedToast"));
        notifyChange();
        await refresh();
      } catch (err) {
        toast.danger(errorMessage(err, locale));
      } finally {
        setBusy(false);
        setConfirmAction(null);
      }
    },
    [locale, notifyChange, refresh, t],
  );

  const handleSingleDelete = useCallback(
    async (task: Task) => {
      setBusy(true);
      try {
        await api<{ deleted: boolean }>(`/api/tasks/${encodeURIComponent(task.id)}?permanent=1`, {
          method: "DELETE",
          headers: { "if-match": String(task.revision) },
        });
        toast.success(t("taskStatus.deleted"));
        notifyChange();
        await refresh();
      } catch (err) {
        toast.danger(errorMessage(err, locale));
      } finally {
        setBusy(false);
        setConfirmAction(null);
      }
    },
    [locale, notifyChange, refresh, t],
  );

  const renderRowMenu = useCallback(
    (task: Task) => (
      <Dropdown>
        <Button
          isIconOnly
          aria-label={t("taskStatus.moreNamed", { name: task.name })}
          size="sm"
          variant="ghost"
        >
          <Glyph name="ellipsisVertical" size={16} />
        </Button>
        <Dropdown.Popover className="min-w-[180px]" placement="bottom end">
          <Dropdown.Menu
            onAction={(key) => {
              const action = String(key);
              if (action === "view") openReminderDetails(task);
              else if (action === "edit") openEditReminder(task);
              else if (action === "duplicate") openDuplicateReminder(task);
              else if (action === "pause") void handleRowStatus(task, "paused");
              else if (action === "resume") void handleRowStatus(task, "active");
              else if (action === "archive") setConfirmAction({ kind: "archive-one", task });
              else if (action === "delete") setConfirmAction({ kind: "delete-one", task });
            }}
          >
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
              <Dropdown.Item
                id="resume"
                textValue={
                  task.status === "archived" ? t("taskStatus.restore") : t("taskStatus.resume")
                }
              >
                <Glyph name="play" size={15} className="text-muted" />
                <Label>
                  {task.status === "archived" ? t("taskStatus.restore") : t("taskStatus.resume")}
                </Label>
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
    ),
    [
      handleRowStatus,
      openDuplicateReminder,
      openEditReminder,
      openReminderDetails,
      t,
      tx,
    ],
  );

  const columns: DataGridColumn<Task>[] = useMemo(
    () => [
      {
        id: "name",
        header: t("taskStatus.tableName"),
        isRowHeader: true,
        minWidth: 230,
        cell: (task) => (
          <div className="flex min-w-0 flex-col gap-0.5 py-0.5">
            <button
              className="text-foreground hover:text-accent truncate text-start text-sm font-semibold"
              type="button"
              onClick={() => openReminderDetails(task)}
            >
              {task.name}
            </button>
            {task.description && (
              <span className="text-muted truncate text-xs">{task.description}</span>
            )}
            {task.lastError && (
              <span className="text-danger truncate text-[11px]">{task.lastError}</span>
            )}
          </div>
        ),
      },
      {
        id: "schedule",
        header: tx("tasks.scheduleSummary"),
        minWidth: 165,
        cell: (task) => (
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-1.5">
              <span className="text-foreground text-xs font-medium">
                {t(`preset.${task.preset}`)}
              </span>
              {task.preset === "custom" && (
                <code className="text-muted font-mono text-[11px]">{task.cron}</code>
              )}
            </div>
            <span className="text-muted text-[11px]">{task.timeZone}</span>
          </div>
        ),
      },
      {
        id: "nextRunAt",
        header: t("taskStatus.nextRun"),
        minWidth: 185,
        cell: (task) => (
          <div className="flex flex-col gap-0.5">
            <span className="text-foreground text-xs font-medium tabular-nums">
              {task.nextRunAt
                ? formatTime(task.nextRunAt, { timeZone: displayTimeZone }, locale)
                : task.status === "paused"
                  ? t("taskStatus.resumeAfterPause")
                  : t("common.noSchedule")}
            </span>
            {task.endDate && (
              <span className="text-muted text-[11px] tabular-nums">
                {t("taskStatus.endsAt", { date: task.endDate }).replace(/^\s*·\s*/, "")}
              </span>
            )}
          </div>
        ),
      },
      {
        id: "counts",
        header: t("taskStatus.deliveryCount"),
        minWidth: 135,
        cell: (task) => (
          <div className="flex flex-col gap-0.5 text-xs tabular-nums">
            <span className="text-foreground font-medium">
              {t("taskStatus.sentCount", { count: task.sentCount })}
            </span>
            <span className="text-muted text-[11px]">
              {task.repeatCount !== null
                ? t("taskStatus.queuedOf", {
                    queued: task.queuedCount,
                    total: task.repeatCount,
                  })
                : t("taskStatus.queuedCount", { queued: task.queuedCount })}
              {task.pendingCount > 0 ? ` · ${t("taskStatus.pendingCount", { count: task.pendingCount })}` : ""}
            </span>
          </div>
        ),
      },
      {
        id: "status",
        header: t("taskStatus.status"),
        minWidth: 115,
        cell: (task) => <TaskStatusChip status={task.status} />,
      },
      {
        id: "actions",
        header: "",
        align: "end",
        width: 64,
        cell: (task) => renderRowMenu(task),
      },
    ],
    [displayTimeZone, locale, openReminderDetails, renderRowMenu, t, tx],
  );

  const emptyBlock = (
    <Card className="p-8">
      <EmptyState size="md">
        <EmptyState.Header>
          <EmptyState.Media variant="icon">
            <Glyph name={hasFilters ? "search" : "bell"} size={22} />
          </EmptyState.Media>
          <EmptyState.Title>
            {hasFilters ? t("taskStatus.noMatching") : t("taskStatus.empty")}
          </EmptyState.Title>
          <EmptyState.Description>{tx("tasks.subtitle")}</EmptyState.Description>
        </EmptyState.Header>
        <EmptyState.Content>
          {hasFilters ? (
            <Button
              size="sm"
              variant="outline"
              onPress={() => {
                setSearchInput("");
                setDebouncedQuery("");
                setStatusFilter("all");
                setPage(1);
              }}
            >
              {t("taskStatus.clearFilters")}
            </Button>
          ) : (
            <Button size="sm" variant="primary" onPress={openNewReminder}>
              <Glyph name="plus" size={14} />
              {t("nav.newReminder")}
            </Button>
          )}
        </EmptyState.Content>
      </EmptyState>
    </Card>
  );

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-foreground text-2xl font-bold tracking-tight">
          {t("page.reminders")}
        </h1>
        <p className="text-muted text-sm">{tx("tasks.subtitle")}</p>
      </header>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden sm:block">
            <Segment
              aria-label={t("taskStatus.filter")}
              className="rb-segment-h9"
              selectedKey={statusFilter}
              onSelectionChange={(key) => {
                setStatusFilter(String(key) as StatusFilter);
                setPage(1);
              }}
            >
              <Segment.Item id="all">{tx("tasks.allStatuses")}</Segment.Item>
              <Segment.Item id="active">{t("taskStatus.active")}</Segment.Item>
              <Segment.Item id="paused">{t("taskStatus.paused")}</Segment.Item>
              <Segment.Item id="completed">{t("taskStatus.completed")}</Segment.Item>
              <Segment.Item id="archived">{t("taskStatus.archived")}</Segment.Item>
            </Segment>
          </div>

          <div className="w-44 sm:hidden">
            <Select
              aria-label={t("taskStatus.filter")}
              className="[&_[data-slot=select-trigger]]:border-border/80 [&_[data-slot=select-trigger]]:bg-surface [&_[data-slot=select-trigger]]:border [&_[data-slot=select-trigger]]:shadow-xs"
              selectedKey={statusFilter}
              variant="secondary"
              onSelectionChange={(key) => {
                setStatusFilter(String(key ?? "all") as StatusFilter);
                setPage(1);
              }}
            >
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id="all" textValue={tx("tasks.allStatuses")}>
                    {tx("tasks.allStatuses")}
                  </ListBox.Item>
                  <ListBox.Item id="active" textValue={t("taskStatus.active")}>
                    {t("taskStatus.active")}
                  </ListBox.Item>
                  <ListBox.Item id="paused" textValue={t("taskStatus.paused")}>
                    {t("taskStatus.paused")}
                  </ListBox.Item>
                  <ListBox.Item id="completed" textValue={t("taskStatus.completed")}>
                    {t("taskStatus.completed")}
                  </ListBox.Item>
                  <ListBox.Item id="archived" textValue={t("taskStatus.archived")}>
                    {t("taskStatus.archived")}
                  </ListBox.Item>
                </ListBox>
              </Select.Popover>
            </Select>
          </div>

          {hasFilters && (
            <Button
              size="sm"
              variant="ghost"
              onPress={() => {
                setSearchInput("");
                setDebouncedQuery("");
                setStatusFilter("all");
                setPage(1);
              }}
            >
              {t("taskStatus.clearFilters")}
            </Button>
          )}
        </div>

        <SearchField
          aria-label={t("taskStatus.search")}
          className="[&_[data-slot=search-field-group]]:border-border/80 [&_[data-slot=search-field-group]]:bg-surface w-full lg:w-72 [&_[data-slot=search-field-group]]:border [&_[data-slot=search-field-group]]:shadow-xs"
          value={searchInput}
          variant="secondary"
          onChange={setSearchInput}
        >
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input placeholder={t("taskStatus.search")} />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>
      </div>

      {error && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{error}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {isLoading ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
        </div>
      ) : tasks.length === 0 ? (
        emptyBlock
      ) : (
        <>
          <div className="hidden md:block">
            <DataGrid
              aria-label={t("taskStatus.reminderList")}
              columns={columns}
              data={tasks}
              getRowId={(item) => item.id}
              selectedKeys={selectedKeys}
              selectionMode="multiple"
              showSelectionCheckboxes
              variant="primary"
              onSelectionChange={setSelectedKeys}
            />
          </div>

          <div className="md:hidden">
            <ListView
              aria-label={t("taskStatus.reminderList")}
              items={tasks}
              selectedKeys={selectedKeys}
              selectionMode="multiple"
              variant="primary"
              onSelectionChange={setSelectedKeys}
            >
              {(task) => (
                <ListView.Item id={task.id} textValue={task.name}>
                  <ListView.ItemContent>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          className="text-foreground truncate text-start text-sm font-semibold"
                          type="button"
                          onClick={() => openReminderDetails(task)}
                        >
                          {task.name}
                        </button>
                        <TaskStatusChip status={task.status} />
                      </div>
                      <ListView.Description>
                        {task.nextRunAt
                          ? formatTime(task.nextRunAt, { timeZone: displayTimeZone }, locale)
                          : t("common.noSchedule")}
                      </ListView.Description>
                    </div>
                  </ListView.ItemContent>
                  <ListView.ItemAction>{renderRowMenu(task)}</ListView.ItemAction>
                </ListView.Item>
              )}
            </ListView>
          </div>

          {data && (
            <PaginationBar
              label={t("records.listPagination")}
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPageChange={setPage}
            />
          )}
        </>
      )}

      {/* Floating Bulk Action Bar */}
      <ActionBar aria-label={t("records.bulk")} isOpen={selectedCount > 0}>
        <div className="rb-action-bar flex items-center gap-2">
          <ActionBar.Prefix>
            <Chip className="shrink-0 tabular-nums" color="accent" size="sm" variant="soft">
              <Chip.Label>{selectedCount}</Chip.Label>
            </Chip>
          </ActionBar.Prefix>
          <Separator className="h-4" orientation="vertical" />
          <ActionBar.Content>
            {hasPausedOrArchivedSelected && (
              <Button
                aria-label={t("taskStatus.resume")}
                isDisabled={busy}
                size="sm"
                variant="ghost"
                onPress={() =>
                  void handleBulkStatus(
                    selectedTasks.filter(
                      (item) => item.status === "paused" || item.status === "archived",
                    ),
                    "active",
                  )
                }
              >
                <Glyph name="play" size={14} />
                <span className="action-bar__label">{t("taskStatus.resume")}</span>
              </Button>
            )}
            {hasActiveSelected && (
              <Button
                aria-label={t("taskStatus.pause")}
                isDisabled={busy}
                size="sm"
                variant="ghost"
                onPress={() =>
                  void handleBulkStatus(
                    selectedTasks.filter((item) => item.status === "active"),
                    "paused",
                  )
                }
              >
                <Glyph name="pause" size={14} />
                <span className="action-bar__label">{t("taskStatus.pause")}</span>
              </Button>
            )}
            {nonArchivedSelected.length > 0 && (
              <Button
                aria-label={t("taskStatus.archive")}
                isDisabled={busy}
                size="sm"
                variant="ghost"
                onPress={() =>
                  setConfirmAction({ kind: "archive-bulk", tasks: nonArchivedSelected })
                }
              >
                <Glyph name="archive" size={14} />
                <span className="action-bar__label">{t("taskStatus.archive")}</span>
              </Button>
            )}
            {archivedSelected.length > 0 && (
              <Button
                aria-label={t("taskStatus.deleteSelected")}
                className="text-danger bg-danger/10"
                isDisabled={busy}
                size="sm"
                variant="ghost"
                onPress={() =>
                  setConfirmAction({ kind: "delete-bulk", tasks: archivedSelected })
                }
              >
                <Glyph name="trash" size={14} />
                <span className="action-bar__label">{t("taskStatus.deleteSelected")}</span>
              </Button>
            )}
          </ActionBar.Content>
          <Separator className="h-4" orientation="vertical" />
          <ActionBar.Suffix>
            <Tooltip>
              <Button
                isIconOnly
                aria-label={t("records.clearSelection")}
                size="sm"
                variant="ghost"
                onPress={() => setSelectedKeys(new Set())}
              >
                <Glyph name="close" size={14} />
              </Button>
              <Tooltip.Content>{t("records.clearSelection")}</Tooltip.Content>
            </Tooltip>
          </ActionBar.Suffix>
        </div>
      </ActionBar>

      {/* Confirmation Dialog */}
      <AlertDialog.Backdrop
        isOpen={confirmAction !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
      >
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon
                status={
                  confirmAction?.kind === "delete-one" || confirmAction?.kind === "delete-bulk"
                    ? "danger"
                    : "warning"
                }
              />
              <AlertDialog.Heading>
                {confirmAction?.kind === "archive-one" &&
                  t("taskStatus.archiveTitle", { name: confirmAction.task.name })}
                {confirmAction?.kind === "delete-one" &&
                  t("taskStatus.deleteTitle", { name: confirmAction.task.name })}
                {confirmAction?.kind === "archive-bulk" && t("taskStatus.bulkArchiveTitle")}
                {confirmAction?.kind === "delete-bulk" &&
                  t("taskStatus.bulkDeleteTitle", { count: confirmAction.tasks.length })}
              </AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">
                {confirmAction?.kind === "archive-one" && t("taskStatus.archiveDescription")}
                {confirmAction?.kind === "delete-one" && t("taskStatus.deleteDescription")}
                {confirmAction?.kind === "archive-bulk" && t("taskStatus.bulkArchiveDescription")}
                {confirmAction?.kind === "delete-bulk" && t("taskStatus.bulkDeleteDescription")}
              </p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="outline" onPress={() => setConfirmAction(null)}>
                {t("common.cancel")}
              </Button>
              <Button
                isPending={busy}
                variant={
                  confirmAction?.kind === "delete-one" || confirmAction?.kind === "delete-bulk"
                    ? "danger"
                    : "primary"
                }
                onPress={() => {
                  if (!confirmAction) return;
                  if (confirmAction.kind === "archive-one") {
                    void handleSingleArchive(confirmAction.task);
                  } else if (confirmAction.kind === "delete-one") {
                    void handleSingleDelete(confirmAction.task);
                  } else if (confirmAction.kind === "archive-bulk") {
                    void handleBulkStatus(confirmAction.tasks, "archived");
                  } else if (confirmAction.kind === "delete-bulk") {
                    void handleBulkDelete(confirmAction.tasks);
                  }
                }}
              >
                {confirmAction?.kind === "archive-one" && t("taskStatus.archiveConfirm")}
                {confirmAction?.kind === "archive-bulk" && t("taskStatus.bulkArchiveConfirm")}
                {(confirmAction?.kind === "delete-one" || confirmAction?.kind === "delete-bulk") &&
                  t("taskStatus.delete")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
  );
}

export default function TasksPage() {
  return (
    <Suspense fallback={null}>
      <TasksPageInner />
    </Suspense>
  );
}
