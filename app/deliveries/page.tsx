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
import { ActionBar, DataGrid, EmptyState, ListView } from "@heroui-pro/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DeliveryDetails } from "@/components/delivery-details";
import { Glyph } from "@/components/icons";
import { useTranslations } from "@/components/locale-provider";
import { PaginationBar } from "@/components/pagination-bar";
import { DeliveryStatusChip } from "@/components/status-chip";
import { useResource } from "@/components/use-resource";
import { useWorkspace } from "@/components/workspace-context";
import {
  SCHEDULE_TIME_ZONE,
  type AppSettings,
  type Delivery,
  type DeliveryFilter,
} from "@/lib/types";
import { api, errorMessage, formatTime, localizeDeliveryDiagnostic } from "@/lib/ui";

const PAGE_SIZE = 12;
type FilterValue = "all" | DeliveryFilter;

function DeliveriesPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale, t, tx } = useTranslations();
  const { notifyChange } = useWorkspace();

  const initialPage = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const initialStatus = (searchParams.get("status") as FilterValue) || "all";
  const initialQ = searchParams.get("q") ?? "";

  const [page, setPage] = useState(initialPage);
  const [statusFilter, setStatusFilter] = useState<FilterValue>(
    ["all", "pending", "sending", "sent", "retrying", "cancelled", "expired"].includes(
      initialStatus,
    )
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
  const [detailDelivery, setDetailDelivery] = useState<Delivery | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmCancelBulk, setConfirmCancelBulk] = useState(false);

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
    router.replace(qs ? `/deliveries?${qs}` : "/deliveries", { scroll: false });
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
    return `/api/deliveries?${params.toString()}`;
  }, [page, statusFilter, debouncedQuery]);

  const { data, error, isLoading, refresh } = useResource<{
    deliveries: Delivery[];
    total: number;
    page: number;
    pageSize: number;
  }>(queryUrl, 5000, true);

  const deliveries = useMemo(() => data?.deliveries ?? [], [data?.deliveries]);

  const selectedKeys = useMemo<Selection>(
    () => (selectionState.scope === queryUrl ? selectionState.keys : new Set()),
    [selectionState, queryUrl],
  );
  const setSelectedKeys = useCallback(
    (keys: Selection) => setSelectionState({ scope: queryUrl, keys }),
    [queryUrl],
  );

  // Only pending deliveries are actionable for bulk retry/cancel
  const actionableSelected = useMemo(() => {
    const pending = deliveries.filter((d) => d.status === "pending");
    if (selectedKeys === "all") return pending;
    const set = selectedKeys as Set<string>;
    return pending.filter((d) => set.has(d.id));
  }, [deliveries, selectedKeys]);

  const selectedCount = actionableSelected.length;
  const hasFilters = statusFilter !== "all" || Boolean(debouncedQuery);

  const handleSelectionChange = useCallback(
    (keys: Selection) => {
      if (keys === "all") {
        setSelectedKeys(new Set(deliveries.filter((d) => d.status === "pending").map((d) => d.id)));
        return;
      }
      const next = new Set<string>();
      const pendingIds = new Set(
        deliveries.filter((d) => d.status === "pending").map((d) => d.id),
      );
      for (const k of keys) {
        if (pendingIds.has(String(k))) next.add(String(k));
      }
      setSelectedKeys(next);
    },
    [deliveries, setSelectedKeys],
  );

  const handleRowRetry = useCallback(
    async (delivery: Delivery) => {
      setBusy(true);
      try {
        await api<{ queued: boolean }>(
          `/api/deliveries/${encodeURIComponent(delivery.id)}/retry`,
          { method: "POST", body: JSON.stringify({}) },
        );
        toast.success(t("delivery.retryQueued"));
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

  const handleBulkAction = useCallback(
    async (action: "retry" | "cancel") => {
      if (!actionableSelected.length) return;
      setBusy(true);
      try {
        const res = await api<{ results: Array<{ id: string; success: boolean }> }>(
          "/api/deliveries",
          {
            method: "PATCH",
            body: JSON.stringify({
              action,
              ids: actionableSelected.map((d) => d.id),
            }),
          },
        );
        const processed = res.results.filter((r) => r.success).length;
        const skipped = res.results.length - processed;
        toast.success(
          t("delivery.processed", {
            count: processed,
            partial: skipped > 0 ? t("delivery.skippedChanged") : "",
          }),
        );
        setSelectedKeys(new Set());
        setConfirmCancelBulk(false);
        notifyChange();
        await refresh();
      } catch (err) {
        toast.danger(errorMessage(err, locale));
      } finally {
        setBusy(false);
      }
    },
    [actionableSelected, locale, notifyChange, refresh, setSelectedKeys, t],
  );

  const renderRowMenu = useCallback(
    (delivery: Delivery) => (
      <Dropdown>
        <Button
          isIconOnly
          aria-label={t("delivery.moreNamed", { name: delivery.taskName })}
          size="sm"
          variant="ghost"
        >
          <Glyph name="ellipsisVertical" size={16} />
        </Button>
        <Dropdown.Popover className="min-w-[175px]" placement="bottom end">
          <Dropdown.Menu
            onAction={(key) => {
              const action = String(key);
              if (action === "details") setDetailDelivery(delivery);
              else if (action === "retry") void handleRowRetry(delivery);
            }}
          >
            <Dropdown.Item id="details" textValue={t("delivery.details")}>
              <Glyph name="info" size={15} className="text-muted" />
              <Label>{t("delivery.details")}</Label>
            </Dropdown.Item>
            {delivery.status === "pending" && (
              <Dropdown.Item id="retry" textValue={t("delivery.retry")}>
                <Glyph name="refresh" size={15} className="text-muted" />
                <Label>{t("delivery.retry")}</Label>
              </Dropdown.Item>
            )}
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    ),
    [handleRowRetry, t],
  );

  const columns: DataGridColumn<Delivery>[] = useMemo(
    () => [
      {
        id: "reminder",
        header: t("delivery.reminder"),
        isRowHeader: true,
        minWidth: 230,
        cell: (delivery) => (
          <div className="flex min-w-0 flex-col gap-0.5 py-0.5">
            <button
              className="text-foreground hover:text-accent truncate text-start text-sm font-semibold"
              type="button"
              onClick={() => setDetailDelivery(delivery)}
            >
              {delivery.taskName}
            </button>
            <span className="text-muted truncate text-xs">
              {delivery.description || tx("deliveries.noBody")}
            </span>
            {delivery.lastError && (
              <span className="text-danger truncate text-[11px]">{localizeDeliveryDiagnostic(delivery.lastError, locale)}</span>
            )}
          </div>
        ),
      },
      {
        id: "times",
        header: t("delivery.times"),
        minWidth: 205,
        cell: (delivery) => (
          <div className="flex flex-col gap-0.5 text-xs tabular-nums">
            <span className="text-foreground font-medium">
              {formatTime(delivery.occurrenceAt, { timeZone: displayTimeZone }, locale)}
            </span>
            <span className="text-muted text-[11px]">
              {delivery.deliveredAt
                ? `${t("delivery.receivedAt")}: ${formatTime(
                    delivery.deliveredAt,
                    { timeZone: displayTimeZone, year: undefined },
                    locale,
                  )}`
                : delivery.status === "pending" && !delivery.manualOnly
                  ? `${t("delivery.nextAttempt")}: ${formatTime(
                      delivery.nextAttemptAt,
                      { timeZone: displayTimeZone, year: undefined },
                      locale,
                    )}`
                  : `${t("delivery.updatedAt")}: ${formatTime(
                      delivery.updatedAt,
                      { timeZone: displayTimeZone, year: undefined },
                      locale,
                    )}`}
            </span>
          </div>
        ),
      },
      {
        id: "attempts",
        header: t("delivery.attempts"),
        minWidth: 95,
        align: "center",
        cell: (delivery) => (
          <span className="text-foreground text-xs font-medium tabular-nums">
            {delivery.attempts}
          </span>
        ),
      },
      {
        id: "status",
        header: t("delivery.status"),
        minWidth: 135,
        cell: (delivery) => <DeliveryStatusChip delivery={delivery} />,
      },
      {
        id: "actions",
        header: "",
        align: "end",
        width: 56,
        cell: (delivery) => renderRowMenu(delivery),
      },
    ],
    [displayTimeZone, locale, renderRowMenu, t, tx],
  );

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-foreground text-2xl font-bold tracking-tight">
          {t("page.deliveries")}
        </h1>
        <p className="text-muted text-sm">{tx("deliveries.subtitle")}</p>
      </header>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-48">
            <Select
              aria-label={t("delivery.filter")}
              className="[&_[data-slot=select-trigger]]:border-border/80 [&_[data-slot=select-trigger]]:bg-surface [&_[data-slot=select-trigger]]:border [&_[data-slot=select-trigger]]:shadow-xs"
              selectedKey={statusFilter}
              variant="secondary"
              onSelectionChange={(key) => {
                setStatusFilter(String(key ?? "all") as FilterValue);
                setPage(1);
              }}
            >
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id="all" textValue={t("delivery.filterAll")}>
                    {t("delivery.filterAll")}
                  </ListBox.Item>
                  <ListBox.Item id="pending" textValue={t("deliveryStatus.pending")}>
                    {t("deliveryStatus.pending")}
                  </ListBox.Item>
                  <ListBox.Item id="retrying" textValue={t("deliveryStatus.retrying")}>
                    {t("deliveryStatus.retrying")}
                  </ListBox.Item>
                  <ListBox.Item id="sending" textValue={t("deliveryStatus.sending")}>
                    {t("deliveryStatus.sending")}
                  </ListBox.Item>
                  <ListBox.Item id="sent" textValue={t("deliveryStatus.sent")}>
                    {t("deliveryStatus.sent")}
                  </ListBox.Item>
                  <ListBox.Item id="cancelled" textValue={t("deliveryStatus.cancelled")}>
                    {t("deliveryStatus.cancelled")}
                  </ListBox.Item>
                  <ListBox.Item id="expired" textValue={t("deliveryStatus.expired")}>
                    {t("deliveryStatus.expired")}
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
          aria-label={t("delivery.search")}
          className="[&_[data-slot=search-field-group]]:border-border/80 [&_[data-slot=search-field-group]]:bg-surface w-full sm:w-72 [&_[data-slot=search-field-group]]:border [&_[data-slot=search-field-group]]:shadow-xs"
          value={searchInput}
          variant="secondary"
          onChange={setSearchInput}
        >
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input placeholder={t("delivery.search")} />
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
      ) : deliveries.length === 0 ? (
        <Card className="p-8">
          <EmptyState size="md">
            <EmptyState.Header>
              <EmptyState.Media variant="icon">
                <Glyph name={hasFilters ? "search" : "inbox"} size={22} />
              </EmptyState.Media>
              <EmptyState.Title>
                {hasFilters ? t("delivery.noMatching") : t("delivery.empty")}
              </EmptyState.Title>
              <EmptyState.Description>{tx("deliveries.subtitle")}</EmptyState.Description>
            </EmptyState.Header>
            {hasFilters && (
              <EmptyState.Content>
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
              </EmptyState.Content>
            )}
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="hidden md:block">
            <DataGrid
              aria-label={t("delivery.list")}
              columns={columns}
              data={deliveries}
              getRowId={(item) => item.id}
              selectedKeys={selectedKeys}
              selectionMode="multiple"
              showSelectionCheckboxes
              variant="primary"
              onSelectionChange={handleSelectionChange}
            />
          </div>

          <div className="md:hidden">
            <ListView
              aria-label={t("delivery.list")}
              items={deliveries}
              selectedKeys={selectedKeys}
              selectionMode="multiple"
              variant="primary"
              onSelectionChange={handleSelectionChange}
            >
              {(delivery) => (
                <ListView.Item id={delivery.id} textValue={delivery.taskName}>
                  <ListView.ItemContent>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          className="text-foreground truncate text-start text-sm font-semibold"
                          type="button"
                          onClick={() => setDetailDelivery(delivery)}
                        >
                          {delivery.taskName}
                        </button>
                        <DeliveryStatusChip delivery={delivery} />
                      </div>
                      <ListView.Description>
                        {formatTime(delivery.occurrenceAt, { timeZone: displayTimeZone }, locale)}
                      </ListView.Description>
                    </div>
                  </ListView.ItemContent>
                  <ListView.ItemAction>{renderRowMenu(delivery)}</ListView.ItemAction>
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
            <Button
              aria-label={t("delivery.retryMany")}
              isDisabled={busy}
              size="sm"
              variant="ghost"
              onPress={() => void handleBulkAction("retry")}
            >
              <Glyph name="refresh" size={14} />
              <span className="action-bar__label">{t("delivery.retryMany")}</span>
            </Button>
            <Button
              aria-label={t("delivery.cancelMany")}
              className="text-danger bg-danger/10"
              isDisabled={busy}
              size="sm"
              variant="ghost"
              onPress={() => setConfirmCancelBulk(true)}
            >
              <Glyph name="close" size={14} />
              <span className="action-bar__label">{t("delivery.cancelMany")}</span>
            </Button>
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

      <DeliveryDetails
        delivery={detailDelivery}
        displayTimeZone={displayTimeZone}
        onChanged={() => void refresh()}
        onClose={() => setDetailDelivery(null)}
      />

      <AlertDialog.Backdrop isOpen={confirmCancelBulk} onOpenChange={setConfirmCancelBulk}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{t("delivery.cancelSelectedTitle")}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">
                {t("delivery.cancelSelectedDescription")}
              </p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="outline" onPress={() => setConfirmCancelBulk(false)}>
                {t("delivery.keep")}
              </Button>
              <Button
                isPending={busy}
                variant="danger"
                onPress={() => void handleBulkAction("cancel")}
              >
                {t("delivery.cancelMany")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
  );
}

export default function DeliveriesPage() {
  return (
    <Suspense fallback={null}>
      <DeliveriesPageInner />
    </Suspense>
  );
}
