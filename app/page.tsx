"use client";

import { Alert, Button, Card, Chip, Skeleton, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { ChartTooltip, EmptyState, ListView } from "@heroui-pro/react";
import { BarChart } from "@heroui-pro/react/bar-chart";
import { KPI } from "@heroui-pro/react/kpi";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { AgendaDetails } from "@/components/agenda-details";
import { Glyph } from "@/components/icons";
import { useTranslations } from "@/components/locale-provider";
import { DeliveryStatusChip } from "@/components/status-chip";
import { useResource } from "@/components/use-resource";
import { useNow } from "@/components/use-time";
import { useNavigationGuard } from "@/components/use-unsaved";
import { useWorkspace } from "@/components/workspace-context";
import { localeTags } from "@/lib/i18n";
import { SCHEDULE_TIME_ZONE, type Dashboard } from "@/lib/types";
import { clockTime, deliveryQueueState, formatTime, localDateValue } from "@/lib/ui";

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
  const { openEditReminder, openReminderDetails } = useWorkspace();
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
  }, [data]);

  const todayDate = useMemo(
    () => localDateValue(new Date(nowMs), displayTimeZone),
    [nowMs, displayTimeZone],
  );
  const tomorrowDate = useMemo(
    () => localDateValue(new Date(nowMs + 86_400_000), displayTimeZone),
    [nowMs, displayTimeZone],
  );

  const weekdayFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(localeTags[locale], {
        weekday: "short",
        timeZone: "UTC",
      }),
    [locale],
  );

  const nextRunAt = nextTask?.nextRunAt ?? null;
  const nextDateStr = useMemo(
    () => (nextRunAt ? localDateValue(new Date(nextRunAt), displayTimeZone) : null),
    [nextRunAt, displayTimeZone],
  );

  const nextDayLabel = useMemo(() => {
    if (!nextRunAt || !nextDateStr) return "";
    if (nextDateStr === todayDate) return t("overview.today");
    if (nextDateStr === tomorrowDate) return t("overview.tomorrow");
    return formatTime(
      nextRunAt,
      {
        timeZone: displayTimeZone,
        year: nextDateStr.slice(0, 4) === todayDate.slice(0, 4) ? undefined : "numeric",
        hour: undefined,
        minute: undefined,
      },
      locale,
    );
  }, [displayTimeZone, locale, nextDateStr, nextRunAt, t, todayDate, tomorrowDate]);

  const filteredUpcoming = useMemo(() => {
    const items = data?.upcoming ?? [];
    if (selectedDay === "all") return items.slice(0, 6);
    return items
      .filter((item) => localDateValue(new Date(item.occurrenceAt), displayTimeZone) === selectedDay)
      .slice(0, 6);
  }, [data?.upcoming, displayTimeZone, selectedDay]);

  const sevenDayScheduledTotal = useMemo(
    () => (data?.upcomingDays ?? []).reduce((sum, day) => sum + day.total, 0),
    [data?.upcomingDays],
  );

  const sevenDayHiddenTotal = useMemo(
    () => (data?.upcomingDays ?? []).reduce((sum, day) => sum + day.hidden, 0),
    [data?.upcomingDays],
  );

  const selectedDayTotal = useMemo(() => {
    if (selectedDay === "all") return sevenDayScheduledTotal;
    return data?.upcomingDays.find((d) => d.date === selectedDay)?.total ?? 0;
  }, [data?.upcomingDays, selectedDay, sevenDayScheduledTotal]);

  const remainingHidden = Math.max(0, selectedDayTotal - filteredUpcoming.length);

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
        label: entry.date === todayDate ? t("overview.today") : shortDate,
        sent: entry.sent,
      };
    });
  }, [data?.activity, locale, t, todayDate]);

  const sevenDayActivityTotal = useMemo(
    () => (data?.activity ?? []).reduce((sum, entry) => sum + entry.sent, 0),
    [data?.activity],
  );

  const nextCountdown = nextTask?.nextRunAt
    ? formatRelativeCountdown(nextTask.nextRunAt, nowMs, locale)
    : "";
  const queueState = data ? deliveryQueueState(data.deliveries) : "healthy";

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-foreground text-2xl font-bold tracking-tight">
            {t("page.overview")}
          </h1>
          <p className="text-muted text-sm">{tx("overview.subtitle")}</p>
        </div>
        <span className="text-muted inline-flex items-center gap-1.5 text-xs tabular-nums">
          <Glyph name="globe" size={13} />
          <span>{t("overview.timeZone", { zone: displayTimeZone })}</span>
        </span>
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
          <Skeleton className="h-28 w-full rounded-2xl" />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
          </div>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(20rem,0.95fr)]">
            <Skeleton className="h-80 rounded-2xl" />
            <Skeleton className="h-80 rounded-2xl" />
          </div>
        </div>
      )}

      {data && (
        <>
          {/* Next Reminder Spotlight — crisp horizontal strip */}
          <Card className="gap-3 p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="bg-accent-soft text-accent inline-grid size-6 place-items-center rounded-lg">
                  <Glyph name="bellDot" size={14} />
                </span>
                <span className="text-muted text-xs font-medium">{t("overview.nextReminder")}</span>
              </div>
              {nextTask && (
                <Chip color="accent" size="sm" variant="soft">
                  <Glyph name="clock" size={12} />
                  <Chip.Label className="tabular-nums">
                    {nextCountdown
                      ? tx("overview.countdownIn", { time: nextCountdown })
                      : tx("overview.countdownSoon")}
                  </Chip.Label>
                </Chip>
              )}
            </div>

            {nextTask && nextTask.nextRunAt ? (
              <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
                <time dateTime={nextTask.nextRunAt} className="flex min-w-0 flex-col gap-1 tabular-nums">
                  <span className="text-accent text-3xl leading-none font-bold tracking-tight">
                    {clockTime(nextTask.nextRunAt, displayTimeZone, locale)}
                  </span>
                  <span className="text-muted text-xs">{nextDayLabel}</span>
                </time>

                <div className="min-w-0 space-y-1">
                  <h2 className="text-foreground line-clamp-1 text-base font-semibold [overflow-wrap:anywhere]">
                    {nextTask.name}
                  </h2>
                  <p className="text-muted line-clamp-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
                    {nextTask.description || t(`preset.${nextTask.preset}`)}
                  </p>
                </div>

                <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-1 sm:justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    onPress={() => openReminderDetails(nextTask)}
                  >
                    {tx("overview.viewDetails")}
                  </Button>
                  <Button size="sm" variant="ghost" onPress={() => openEditReminder(nextTask)}>
                    {t("overview.editReminder")}
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-muted text-sm">{t("overview.noNextReminder")}</p>
            )}
          </Card>

          {/* 4-Card KPI Strip — separate balanced HeroUI KPI cards without meaningless divider lines */}
          <section
            aria-label={t("overview.metricLabel")}
            className="grid grid-cols-2 gap-4 md:grid-cols-4"
          >
            <KPI className="bg-surface shadow-surface rounded-2xl p-4 sm:p-5">
              <KPI.Header>
                <KPI.Icon className="bg-accent-soft text-accent">
                  <Glyph name="bell" size={16} />
                </KPI.Icon>
                <KPI.Title className="text-xs sm:text-sm">{t("overview.activeReminders")}</KPI.Title>
              </KPI.Header>
              <KPI.Content className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <KPI.Value className="tabular-nums" maximumFractionDigits={0} value={data.stats.active} />
                <span className="text-muted text-xs whitespace-nowrap tabular-nums">
                  {tx("overview.pausedCount", { count: data.stats.paused })}
                </span>
              </KPI.Content>
            </KPI>

            <KPI className="bg-surface shadow-surface rounded-2xl p-4 sm:p-5">
              <KPI.Header>
                <KPI.Icon status="success">
                  <Glyph name="circleCheck" size={16} />
                </KPI.Icon>
                <KPI.Title className="text-xs sm:text-sm">{t("overview.deliveredToday")}</KPI.Title>
              </KPI.Header>
              <KPI.Content className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <KPI.Value className="tabular-nums" maximumFractionDigits={0} value={data.stats.todaySent} />
                <span className="text-muted text-xs whitespace-nowrap tabular-nums">
                  {tx("overview.totalVolume", { count: data.stats.totalSent })}
                </span>
              </KPI.Content>
            </KPI>

            <KPI className="bg-surface shadow-surface rounded-2xl p-4 sm:p-5">
              <KPI.Header>
                <KPI.Icon
                  className={queueState === "healthy" ? "bg-surface-secondary text-muted" : undefined}
                  status={queueState === "healthy" ? undefined : "warning"}
                >
                  <Glyph name="send" size={16} />
                </KPI.Icon>
                <KPI.Title className="text-xs sm:text-sm">{t("overview.pendingDeliveries")}</KPI.Title>
              </KPI.Header>
              <KPI.Content className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <KPI.Value className="tabular-nums" maximumFractionDigits={0} value={data.deliveries.pending} />
                <span className="text-muted text-xs whitespace-nowrap tabular-nums">
                  {queueState === "needsAttention"
                    ? t("overview.needsAttention", { count: data.deliveries.needsAttention })
                    : queueState === "retrying"
                      ? `${t("overview.retrying")}: ${data.deliveries.retrying}`
                      : tx("overview.activeQueueHealthy")}
                </span>
              </KPI.Content>
            </KPI>

            <KPI className="bg-surface shadow-surface rounded-2xl p-4 sm:p-5">
              <KPI.Header>
                <KPI.Icon className="bg-accent-soft text-accent">
                  <Glyph name="calendar" size={16} />
                </KPI.Icon>
                <KPI.Title className="text-xs sm:text-sm">{t("overview.nextSevenDays")}</KPI.Title>
              </KPI.Header>
              <KPI.Content className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <KPI.Value
                  className="tabular-nums"
                  maximumFractionDigits={0}
                  value={sevenDayScheduledTotal}
                />
                <span className="text-muted text-xs whitespace-nowrap tabular-nums">
                  {tx("overview.sevenDayDeliveries")}: {sevenDayActivityTotal}
                </span>
              </KPI.Content>
            </KPI>
          </section>

          {/* Main 2-Column Analytical & Schedule Grid */}
          <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(20rem,0.95fr)]">
            {/* Left: Next 7 Days Interactive Schedule */}
            <Card className="min-w-0 gap-4 p-5 sm:p-6">
              <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="flex items-baseline gap-2.5">
                  <h2 className="text-foreground text-base font-semibold">
                    {t("overview.nextSevenDays")}
                  </h2>
                  <span className="text-muted text-xs tabular-nums">
                    {tx("overview.sevenDayCount", { count: sevenDayScheduledTotal })}
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => guardNavigation(() => router.push("/tasks"))}
                >
                  {t("overview.allReminders")}
                  <Glyph name="chevronRight" size={14} />
                </Button>
              </header>

              {data.upcomingDays.length > 0 && (
                <ToggleButtonGroup
                  disallowEmptySelection
                  isDetached
                  aria-label={t("overview.filterByDate")}
                  className="grid w-full grid-cols-4 gap-1.5 sm:grid-cols-8"
                  selectedKeys={[selectedDay]}
                  selectionMode="single"
                  onSelectionChange={(keys) => {
                    const selected = keys.values().next().value;
                    if (typeof selected === "string") setSelectedDay(selected);
                  }}
                >
                  <ToggleButton
                    className="h-auto min-h-14 w-full min-w-0 rounded-xl px-1.5 py-2 text-xs font-medium"
                    id="all"
                    variant="ghost"
                  >
                    {t("overview.allDays")}
                  </ToggleButton>
                  {data.upcomingDays.map((day, index) => (
                    <ToggleButton
                      key={day.date}
                      aria-label={t("overview.dateSummary", { date: day.date, count: day.total })}
                      className="h-auto min-h-14 w-full min-w-0 flex-col gap-0.5 rounded-xl px-1.5 py-2 tabular-nums"
                      id={day.date}
                      variant="ghost"
                    >
                      <small className="text-[11px] leading-none opacity-70">
                        {index === 0
                          ? t("overview.today")
                          : weekdayFormatter.format(new Date(`${day.date}T12:00:00Z`))}
                      </small>
                      <span className="text-sm leading-tight font-semibold">
                        {Number(day.date.slice(8))}
                      </span>
                      <small className="text-[11px] leading-none opacity-70">
                        {t("overview.totalForDay", { count: day.total })}
                      </small>
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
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
                <div className="py-6">
                  <EmptyState size="sm">
                    <EmptyState.Header>
                      <EmptyState.Media variant="icon">
                        <Glyph name="calendar" size={18} />
                      </EmptyState.Media>
                      <EmptyState.Title>{t("overview.noSchedule")}</EmptyState.Title>
                    </EmptyState.Header>
                  </EmptyState>
                </div>
              ) : (
                <ListView
                  aria-label={t("overview.nextSevenDays")}
                  className="w-full min-w-0"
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
                    <ListView.Item
                      className="min-h-14 min-w-0 px-2"
                      id={item.rowId}
                      textValue={item.name}
                    >
                      <ListView.ItemContent className="min-w-0 flex-1 gap-3">
                        <div className="flex w-14 shrink-0 flex-col items-start gap-0.5 tabular-nums">
                          <time
                            className="text-foreground text-sm font-semibold"
                            dateTime={item.occurrenceAt}
                          >
                            {clockTime(item.occurrenceAt, displayTimeZone, locale)}
                          </time>
                          <small className="text-muted text-[11px]">
                            {localDateValue(new Date(item.occurrenceAt), displayTimeZone)
                              .slice(5)
                              .replace("-", "/")}
                          </small>
                        </div>

                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <ListView.Title className="block min-w-0 truncate">
                            {item.name}
                          </ListView.Title>
                          <ListView.Description className="block min-w-0 truncate">
                            {t(`preset.${item.preset}`)}
                          </ListView.Description>
                        </div>

                        <Glyph name="chevronRight" size={14} className="text-muted shrink-0" />
                      </ListView.ItemContent>
                    </ListView.Item>
                  )}
                </ListView>
              )}

              {(remainingHidden > 0 || data.upcoming.length > 0 || sevenDayHiddenTotal > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-muted text-xs tabular-nums">
                    {remainingHidden > 0
                      ? selectedDay === "all"
                        ? t("overview.sevenDayTotal", {
                            count: sevenDayScheduledTotal,
                            hidden: remainingHidden,
                          })
                        : t("overview.dayTotal", {
                            count: selectedDayTotal,
                            hidden: remainingHidden,
                          })
                      : tx("overview.sevenDayCount", { count: sevenDayScheduledTotal })}
                  </span>
                  <Button size="sm" variant="outline" onPress={() => setAgendaOpen(true)}>
                    {t("overview.viewFullSchedule")}
                  </Button>
                </div>
              )}
            </Card>

            {/* Right: Recent Deliveries + 7-Day Activity Chart */}
            <div className="flex min-w-0 flex-col gap-6">
              <Card className="min-w-0 gap-4 p-5 sm:p-6">
                <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <h2 className="text-foreground text-base font-semibold">
                    {t("overview.recentDeliveries")}
                  </h2>
                  <Button
                    size="sm"
                    variant="ghost"
                    onPress={() => guardNavigation(() => router.push("/deliveries"))}
                  >
                    {t("overview.viewHistory")}
                    <Glyph name="chevronRight" size={14} />
                  </Button>
                </header>

                {data.recent.length === 0 ? (
                  <div className="py-4">
                    <EmptyState size="sm">
                      <EmptyState.Header>
                        <EmptyState.Media variant="icon">
                          <Glyph name="inbox" size={18} />
                        </EmptyState.Media>
                        <EmptyState.Title>{t("overview.noRecentDeliveries")}</EmptyState.Title>
                      </EmptyState.Header>
                    </EmptyState>
                  </div>
                ) : (
                  <ListView
                    aria-label={t("overview.recentList")}
                    items={data.recent.slice(0, 5)}
                    selectionMode="none"
                    variant="secondary"
                    onAction={() => guardNavigation(() => router.push("/deliveries"))}
                  >
                    {(delivery) => (
                      <ListView.Item
                        className="px-2"
                        id={delivery.id}
                        textValue={delivery.taskName}
                      >
                        <ListView.ItemContent>
                          <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <ListView.Title className="block min-w-0 truncate">
                                {delivery.taskName}
                              </ListView.Title>
                              <ListView.Description className="block min-w-0 truncate tabular-nums">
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

              <Card className="min-w-0 gap-4 p-5 sm:p-6">
                <header className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-foreground text-base font-semibold">
                      {t("overview.deliveryActivity")}
                    </h2>
                    <p className="text-muted text-xs">{tx("overview.sevenDayDeliveries")}</p>
                  </div>
                  <Chip color={sevenDayActivityTotal > 0 ? "success" : "default"} size="sm" variant="soft">
                    <Chip.Label className="tabular-nums">{sevenDayActivityTotal}</Chip.Label>
                  </Chip>
                </header>

                {sevenDayActivityTotal === 0 ? (
                  <div className="py-4">
                    <EmptyState size="sm">
                      <EmptyState.Header>
                        <EmptyState.Media variant="icon">
                          <Glyph name="send" size={18} />
                        </EmptyState.Media>
                        <EmptyState.Title>{t("overview.noRecentActivity")}</EmptyState.Title>
                      </EmptyState.Header>
                    </EmptyState>
                  </div>
                ) : (
                  <BarChart data={chartData} height={175}>
                    <BarChart.Grid vertical={false} />
                    <BarChart.XAxis dataKey="label" tickMargin={8} />
                    <BarChart.YAxis allowDecimals={false} width={28} />
                    <BarChart.Bar
                      barSize={20}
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
      />
    </div>
  );
}
