"use client";

import { Alert, Button, Card, Chip, Skeleton } from "@heroui/react";
import { EmptyState, KPIGroup, ListView, Segment } from "@heroui-pro/react";
import { BarChart } from "@heroui-pro/react/bar-chart";
import { ChartTooltip } from "@heroui-pro/react";
import { KPI } from "@heroui-pro/react/kpi";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { AgendaDetails } from "@/components/agenda-details";
import { Glyph } from "@/components/icons";
import { useTranslations } from "@/components/locale-provider";
import { DeliveryStatusChip, TaskStatusChip } from "@/components/status-chip";
import { useResource } from "@/components/use-resource";
import { useNow } from "@/components/use-time";
import { useNavigationGuard } from "@/components/use-unsaved";
import { useWorkspace } from "@/components/workspace-context";
import { localeTags } from "@/lib/i18n";
import { SCHEDULE_TIME_ZONE, type Dashboard } from "@/lib/types";
import { clockTime, formatTime, localDateValue } from "@/lib/ui";

function formatRelativeCountdown(targetIso: string, nowMs: number, locale: string): string {
  const diffMs = Date.parse(targetIso) - nowMs;
  if (!Number.isFinite(diffMs) || diffMs <= 60_000) return "";
  const totalMinutes = Math.round(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return locale.startsWith("zh")
      ? `${days}天${remHours > 0 ? `${remHours}小时` : ""}`
      : `${days}d ${remHours > 0 ? `${remHours}h` : ""}`.trim();
  }
  if (hours > 0) {
    return locale.startsWith("zh")
      ? `${hours}小时${minutes > 0 ? `${minutes}分钟` : ""}`
      : `${hours}h ${minutes > 0 ? `${minutes}m` : ""}`.trim();
  }
  return locale.startsWith("zh") ? `${totalMinutes}分钟` : `${totalMinutes}m`;
}

export default function OverviewPage() {
  const router = useRouter();
  const { locale, t, tx } = useTranslations();
  const { guardNavigation } = useNavigationGuard();
  const { openEditReminder, openNewReminder, openReminderDetails } = useWorkspace();
  const nowMs = useNow(15_000);

  const { data, error, isLoading, refresh } = useResource<Dashboard>("/api/overview", 5000, true);
  const [selectedDay, setSelectedDay] = useState<string>("all");
  const [agendaOpen, setAgendaOpen] = useState(false);

  const displayTimeZone = data?.displayTimeZone || SCHEDULE_TIME_ZONE;

  const taskMap = useMemo(() => {
    const map = new Map<string, Dashboard["tasks"][number]>();
    for (const task of data?.tasks ?? []) map.set(task.id, task);
    return map;
  }, [data?.tasks]);

  const nextTask = useMemo(() => {
    if (!data?.tasks.length) return null;
    const withNext = data.tasks
      .filter((task) => task.status === "active" && task.nextRunAt)
      .sort((a, b) => Date.parse(a.nextRunAt!) - Date.parse(b.nextRunAt!));
    return withNext[0] ?? null;
  }, [data?.tasks]);

  const todayDate = useMemo(
    () => localDateValue(new Date(nowMs), displayTimeZone),
    [nowMs, displayTimeZone],
  );
  const tomorrowDate = useMemo(
    () => localDateValue(new Date(nowMs + 86_400_000), displayTimeZone),
    [nowMs, displayTimeZone],
  );

  const dayLabel = (dateStr: string) => {
    if (dateStr === todayDate) return t("overview.today");
    if (dateStr === tomorrowDate) return t("overview.tomorrow");
    const parsed = new Date(`${dateStr}T12:00:00Z`);
    return new Intl.DateTimeFormat(localeTags[locale], {
      month: "numeric",
      day: "numeric",
      weekday: "short",
      timeZone: "UTC",
    }).format(parsed);
  };

  const filteredUpcoming = useMemo(() => {
    const items = data?.upcoming ?? [];
    if (selectedDay === "all") return items.slice(0, 12);
    return items
      .filter((item) => localDateValue(new Date(item.occurrenceAt), displayTimeZone) === selectedDay)
      .slice(0, 12);
  }, [data?.upcoming, displayTimeZone, selectedDay]);

  const sevenDayScheduledTotal = useMemo(
    () => (data?.upcomingDays ?? []).reduce((sum, day) => sum + day.total, 0),
    [data?.upcomingDays],
  );

  const sevenDayHiddenTotal = useMemo(
    () => (data?.upcomingDays ?? []).reduce((sum, day) => sum + day.hidden, 0),
    [data?.upcomingDays],
  );

  const chartData = useMemo(() => {
    return (data?.activity ?? []).map((entry) => {
      const parsed = new Date(`${entry.date}T12:00:00Z`);
      const shortDate = new Intl.DateTimeFormat(localeTags[locale], {
        month: "numeric",
        day: "numeric",
        timeZone: "UTC",
      }).format(parsed);
      return {
        date: entry.date,
        label: shortDate,
        sent: entry.sent,
      };
    });
  }, [data?.activity, locale]);

  const sevenDayActivityTotal = useMemo(
    () => (data?.activity ?? []).reduce((sum, entry) => sum + entry.sent, 0),
    [data?.activity],
  );

  const nextCountdown = nextTask?.nextRunAt
    ? formatRelativeCountdown(nextTask.nextRunAt, nowMs, locale)
    : "";

  return (
    <div className="flex flex-col gap-6 pt-2">
      {/* Page Header */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-foreground text-2xl font-bold tracking-tight">
            {t("page.overview")}
          </h1>
          <p className="text-muted text-sm">{tx("overview.subtitle")}</p>
        </div>
        <Chip size="sm" variant="soft">
          <Glyph name="globe" size={13} className="text-muted" />
          <Chip.Label>{t("overview.timeZone", { zone: displayTimeZone })}</Chip.Label>
        </Chip>
      </header>

      {error && !data && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t("common.workspaceUnavailable")}</Alert.Title>
            <Alert.Description>{error}</Alert.Description>
            <Button className="mt-2" size="sm" variant="outline" onPress={refresh}>
              {t("common.retry")}
            </Button>
          </Alert.Content>
        </Alert>
      )}

      {error && data && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{t("common.syncUnavailable")}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {data && data.defaultChannel.type === "bark" && !data.defaultChannel.credentialConfigured && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t("overview.defaultBarkMissing")}</Alert.Title>
            <Button
              className="mt-2 sm:hidden"
              size="sm"
              variant="outline"
              onPress={() => guardNavigation(() => router.push("/settings?tab=channels"))}
            >
              {t("overview.openChannels")}
            </Button>
          </Alert.Content>
          <Button
            className="hidden shrink-0 sm:inline-flex"
            size="sm"
            variant="outline"
            onPress={() => guardNavigation(() => router.push("/settings?tab=channels"))}
          >
            {t("overview.openChannels")}
          </Button>
        </Alert>
      )}

      {/* Loading Skeleton */}
      {isLoading && (
        <div className="flex flex-col gap-6">
          <Skeleton className="h-36 w-full rounded-2xl" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.15fr_0.85fr]">
            <Skeleton className="h-80 rounded-2xl" />
            <Skeleton className="h-80 rounded-2xl" />
          </div>
        </div>
      )}

      {data && (
        <>
          {/* Next Reminder Spotlight */}
          <Card className="rounded-2xl p-6">
            {nextTask && nextTask.nextRunAt ? (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="bg-accent-soft text-accent inline-grid size-8 place-items-center rounded-xl">
                      <Glyph name="bellDot" size={16} />
                    </span>
                    <span className="text-muted text-xs font-semibold">
                      {t("overview.nextReminder")}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip color="accent" size="sm" variant="soft">
                      <Glyph name="clock" size={12} />
                      <Chip.Label className="tabular-nums">
                        {nextCountdown
                          ? tx("overview.countdownIn", { time: nextCountdown })
                          : tx("overview.countdownSoon")}
                      </Chip.Label>
                    </Chip>
                    <TaskStatusChip status={nextTask.status} />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <h2 className="text-foreground text-xl font-bold tracking-tight">
                    {nextTask.name}
                  </h2>
                  {nextTask.description && (
                    <p className="text-muted line-clamp-2 max-w-2xl text-sm leading-relaxed">
                      {nextTask.description}
                    </p>
                  )}
                  <p className="text-foreground mt-1 text-sm font-medium tabular-nums">
                    {formatTime(nextTask.nextRunAt, { timeZone: displayTimeZone }, locale)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="primary"
                    onPress={() => openReminderDetails(nextTask)}
                  >
                    {tx("overview.viewDetails")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onPress={() => openEditReminder(nextTask)}
                  >
                    <Glyph name="edit" size={14} />
                    {t("overview.editReminder")}
                  </Button>
                </div>
              </div>
            ) : (
              <EmptyState size="sm">
                <EmptyState.Header>
                  <EmptyState.Media variant="icon">
                    <Glyph name="bell" size={20} />
                  </EmptyState.Media>
                  <EmptyState.Title>{t("overview.noNextReminder")}</EmptyState.Title>
                  <EmptyState.Description>{tx("overview.subtitle")}</EmptyState.Description>
                </EmptyState.Header>
                <EmptyState.Content>
                  <Button size="sm" variant="primary" onPress={openNewReminder}>
                    <Glyph name="plus" size={14} />
                    {t("nav.newReminder")}
                  </Button>
                </EmptyState.Content>
              </EmptyState>
            )}
          </Card>

          {/* 4-Card KPI Group */}
          <section aria-label={t("overview.metricLabel")}>
            <KPIGroup className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
              <KPI>
                <KPI.Header>
                  <KPI.Icon>
                    <Glyph name="bell" size={16} className="text-accent" />
                  </KPI.Icon>
                  <KPI.Title>{t("overview.activeReminders")}</KPI.Title>
                </KPI.Header>
                <KPI.Content>
                  <KPI.Value maximumFractionDigits={0} value={data.stats.active} />
                  <span className="text-muted text-xs tabular-nums">
                    {tx("overview.pausedCount", { count: data.stats.paused })}
                  </span>
                </KPI.Content>
              </KPI>

              <KPIGroup.Separator />

              <KPI>
                <KPI.Header>
                  <KPI.Icon status="success">
                    <Glyph name="circleCheck" size={16} />
                  </KPI.Icon>
                  <KPI.Title>{t("overview.deliveredToday")}</KPI.Title>
                </KPI.Header>
                <KPI.Content>
                  <KPI.Value maximumFractionDigits={0} value={data.stats.todaySent} />
                  <span className="text-muted text-xs tabular-nums">
                    {tx("overview.totalVolume", { count: data.stats.totalSent })}
                  </span>
                </KPI.Content>
              </KPI>

              <KPIGroup.Separator />

              <KPI>
                <KPI.Header>
                  <KPI.Icon status={data.deliveries.retrying > 0 ? "warning" : undefined}>
                    <Glyph name="send" size={16} />
                  </KPI.Icon>
                  <KPI.Title>{t("overview.pendingDeliveries")}</KPI.Title>
                </KPI.Header>
                <KPI.Content>
                  <KPI.Value maximumFractionDigits={0} value={data.deliveries.pending} />
                  <span className="text-muted text-xs tabular-nums">
                    {data.deliveries.retrying > 0
                      ? `${t("overview.retrying")}: ${data.deliveries.retrying}`
                      : tx("overview.activeQueueHealthy")}
                  </span>
                </KPI.Content>
              </KPI>

              <KPIGroup.Separator />

              <KPI>
                <KPI.Header>
                  <KPI.Icon>
                    <Glyph name="calendar" size={16} className="text-accent" />
                  </KPI.Icon>
                  <KPI.Title>{t("overview.nextSevenDays")}</KPI.Title>
                </KPI.Header>
                <KPI.Content>
                  <KPI.Value maximumFractionDigits={0} value={sevenDayScheduledTotal} />
                  <span className="text-muted text-xs tabular-nums">
                    {tx("overview.sevenDayDeliveries")}: {sevenDayActivityTotal}
                  </span>
                </KPI.Content>
              </KPI>
            </KPIGroup>
          </section>

          {/* Analytical & Schedule Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.15fr_0.85fr]">
            {/* Left: Next 7 Days Schedule */}
            <Card className="flex flex-col gap-4 rounded-2xl p-6">
              <Card.Header className="flex flex-row items-center justify-between gap-3 p-0">
                <div>
                  <Card.Title className="text-base font-semibold">
                    {t("overview.nextSevenDays")}
                  </Card.Title>
                  <Card.Description className="text-muted text-xs">
                    {tx("overview.sevenDayCount", { count: sevenDayScheduledTotal })}
                  </Card.Description>
                </div>
                <Button size="sm" variant="outline" onPress={() => setAgendaOpen(true)}>
                  {t("overview.viewFullSchedule")}
                </Button>
              </Card.Header>

              {data.upcomingDays.length > 0 && (
                <div className="overflow-x-auto pb-1">
                  <Segment
                    aria-label={t("overview.filterByDate")}
                    selectedKey={selectedDay}
                    size="sm"
                    onSelectionChange={(key) => setSelectedDay(String(key))}
                  >
                    <Segment.Item id="all">{t("overview.allDays")}</Segment.Item>
                    {data.upcomingDays.map((day) => (
                      <Segment.Item key={day.date} id={day.date}>
                        <span>{dayLabel(day.date)}</span>
                        <span className="text-muted ms-1 tabular-nums">({day.total})</span>
                      </Segment.Item>
                    ))}
                  </Segment>
                </div>
              )}

              {data.forecastTruncated && (
                <Alert status="warning">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Description className="text-xs">
                      {t("overview.forecastTruncated")}
                    </Alert.Description>
                  </Alert.Content>
                </Alert>
              )}

              {filteredUpcoming.length === 0 ? (
                <EmptyState size="sm">
                  <EmptyState.Header>
                    <EmptyState.Media variant="icon">
                      <Glyph name="calendar" size={18} />
                    </EmptyState.Media>
                    <EmptyState.Title>{t("overview.noSchedule")}</EmptyState.Title>
                  </EmptyState.Header>
                </EmptyState>
              ) : (
                <ListView
                  aria-label={t("overview.nextSevenDays")}
                  items={filteredUpcoming.map((item, idx) => {
                    const task = taskMap.get(item.taskId);
                    return {
                      ...item,
                      rowId: `${item.taskId}-${item.occurrenceAt}-${idx}`,
                      name: task?.name ?? t("delivery.reminder"),
                      preset: task?.preset ?? "once",
                    };
                  })}
                  selectionMode="none"
                  variant="secondary"
                  onAction={(key) => {
                    const idPart = String(key).split("-")[0];
                    const item = filteredUpcoming.find(
                      (occ, idx) => `${occ.taskId}-${occ.occurrenceAt}-${idx}` === String(key),
                    );
                    const targetTask = taskMap.get(item?.taskId ?? idPart);
                    if (targetTask) openReminderDetails(targetTask);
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
                          <div className="flex shrink-0 items-center gap-2">
                            <Chip size="sm" variant="soft">
                              {t(`preset.${item.preset}`)}
                            </Chip>
                            <span className="text-foreground text-xs font-semibold tabular-nums">
                              {clockTime(item.occurrenceAt, displayTimeZone, locale)}
                            </span>
                          </div>
                        </div>
                      </ListView.ItemContent>
                    </ListView.Item>
                  )}
                </ListView>
              )}

              {sevenDayHiddenTotal > 0 && (
                <p className="text-muted text-xs">
                  {t("overview.sevenDayTotal", {
                    count: sevenDayScheduledTotal,
                    hidden: sevenDayHiddenTotal,
                  })}
                </p>
              )}
            </Card>

            {/* Right: Activity Chart + Recent Deliveries */}
            <div className="flex min-w-0 flex-col gap-6">
              <Card className="flex flex-col gap-4 rounded-2xl p-6">
                <Card.Header className="flex flex-row items-center justify-between gap-3 p-0">
                  <div>
                    <Card.Title className="text-base font-semibold">
                      {t("overview.deliveryActivity")}
                    </Card.Title>
                    <Card.Description className="text-muted text-xs">
                      {tx("overview.sevenDayDeliveries")}
                    </Card.Description>
                  </div>
                  <Chip color="success" size="sm" variant="soft">
                    <Chip.Label className="tabular-nums">{sevenDayActivityTotal}</Chip.Label>
                  </Chip>
                </Card.Header>

                <Card.Content className="p-0">
                  {sevenDayActivityTotal === 0 ? (
                    <div className="bg-surface-secondary flex h-44 items-center justify-center rounded-xl">
                      <span className="text-muted text-xs">{t("overview.noRecentActivity")}</span>
                    </div>
                  ) : (
                    <BarChart data={chartData} height={190}>
                      <BarChart.Grid vertical={false} />
                      <BarChart.XAxis dataKey="label" tickMargin={8} />
                      <BarChart.YAxis allowDecimals={false} width={28} />
                      <BarChart.Bar
                        barSize={22}
                        dataKey="sent"
                        fill="var(--accent)"
                        radius={[8, 8, 2, 2]}
                      />
                      <BarChart.Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const item = payload[0]?.payload as
                            | { date: string; sent: number }
                            | undefined;
                          if (!item) return null;
                          return (
                            <ChartTooltip>
                              <ChartTooltip.Header>{item.date}</ChartTooltip.Header>
                              <ChartTooltip.Item>
                                <ChartTooltip.Indicator color="var(--accent)" />
                                <ChartTooltip.Label>{t("overview.deliveredToday")}</ChartTooltip.Label>
                                <ChartTooltip.Value>{item.sent}</ChartTooltip.Value>
                              </ChartTooltip.Item>
                            </ChartTooltip>
                          );
                        }}
                      />
                    </BarChart>
                  )}
                </Card.Content>
              </Card>

              <Card className="flex flex-col gap-4 rounded-2xl p-6">
                <Card.Header className="flex flex-row items-center justify-between gap-3 p-0">
                  <Card.Title className="text-base font-semibold">
                    {t("overview.recentDeliveries")}
                  </Card.Title>
                  <Button
                    size="sm"
                    variant="ghost"
                    onPress={() => guardNavigation(() => router.push("/deliveries"))}
                  >
                    {t("overview.viewHistory")}
                    <Glyph name="chevronRight" size={14} />
                  </Button>
                </Card.Header>

                {data.recent.length === 0 ? (
                  <EmptyState size="sm">
                    <EmptyState.Header>
                      <EmptyState.Media variant="icon">
                        <Glyph name="inbox" size={18} />
                      </EmptyState.Media>
                      <EmptyState.Title>{t("overview.noRecentDeliveries")}</EmptyState.Title>
                    </EmptyState.Header>
                  </EmptyState>
                ) : (
                  <ListView
                    aria-label={t("overview.recentList")}
                    items={data.recent.slice(0, 6)}
                    selectionMode="none"
                    variant="secondary"
                    onAction={() => guardNavigation(() => router.push("/deliveries"))}
                  >
                    {(delivery) => (
                      <ListView.Item id={delivery.id} textValue={delivery.taskName}>
                        <ListView.ItemContent>
                          <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                            <div className="min-w-0">
                              <ListView.Title>{delivery.taskName}</ListView.Title>
                              <ListView.Description>
                                {formatTime(
                                  delivery.deliveredAt ?? delivery.occurrenceAt,
                                  { timeZone: displayTimeZone, year: undefined },
                                  locale,
                                )}
                              </ListView.Description>
                            </div>
                            <DeliveryStatusChip delivery={delivery} />
                          </div>
                        </ListView.ItemContent>
                      </ListView.Item>
                    )}
                  </ListView>
                )}
              </Card>
            </div>
          </div>
        </>
      )}

      <AgendaDetails
        displayTimeZone={displayTimeZone}
        isOpen={agendaOpen}
        selectedDate={selectedDay === "all" ? null : selectedDay}
        onClose={() => setAgendaOpen(false)}
        onSelectTask={(taskId) => {
          const found = taskMap.get(taskId);
          if (found) {
            setAgendaOpen(false);
            openReminderDetails(found);
          }
        }}
      />
    </div>
  );
}
