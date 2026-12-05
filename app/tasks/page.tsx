"use client";

import type { Selection } from "react-aria-components/Table";
import {
  Alert,
  Button,
  Card,
  Chip,
  ListBox,
  SearchField,
  Select,
  Separator,
  Skeleton,
  Tooltip,
} from "@heroui/react";
import { ActionBar, EmptyState, Segment } from "@heroui-pro/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Glyph } from "@/components/icons";
import { useTranslations } from "@/components/locale-provider";
import { PaginationBar } from "@/components/pagination-bar";
import { TaskCollection } from "@/components/tasks/task-collection";
import { TaskConfirmationDialog } from "@/components/tasks/task-confirmation";
import { useTaskActions } from "@/components/tasks/use-task-actions";
import { useResource } from "@/components/use-resource";
import { useWorkspace } from "@/components/workspace-context";
import { SCHEDULE_TIME_ZONE, type AppSettings, type Task, type TaskStatus } from "@/lib/types";
import { api } from "@/lib/ui";

const PAGE_SIZE = 12;
type StatusFilter = "all" | TaskStatus;

function TasksPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t, tx } = useTranslations();
  const { openNewReminder } = useWorkspace();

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
  const { busy, confirmAction, setConfirmAction, confirm, handleRowStatus, handleBulkStatus } =
    useTaskActions({ refresh, setSelectedKeys });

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
          <TaskCollection
            tasks={tasks}
            selectedKeys={selectedKeys}
            onSelectionChange={setSelectedKeys}
            displayTimeZone={displayTimeZone}
            busy={busy}
            onStatus={handleRowStatus}
            onConfirm={setConfirmAction}
          />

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

      <TaskConfirmationDialog
        action={confirmAction}
        busy={busy}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => { void confirm(); }}
      />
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
