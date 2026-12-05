import { calendarDays } from "../cron";
import { SCHEDULE_TIME_ZONE } from "../types";
import { statement } from "./core";

export function dashboardStats(now = new Date(), timeZone = SCHEDULE_TIME_ZONE): {
  stats: { active: number; paused: number; todaySent: number; totalSent: number };
  activity: Array<{ date: string; sent: number }>;
} {
  const today = calendarDays(now, timeZone)[0];
  const days = calendarDays(new Date(today.start - 6 * 86_400_000 + 12 * 3_600_000), timeZone);
  const counts = statement(`SELECT COUNT(CASE WHEN status = 'active' THEN 1 END) active, COUNT(CASE WHEN status = 'paused' THEN 1 END) paused,
    COALESCE(SUM(sent_count), 0) totalSent FROM tasks`).get() as { active: number; paused: number; totalSent: number };
  const activity = days.map((day) => ({ date: day.date, sent: (statement("SELECT COUNT(*) sent FROM deliveries WHERE status = 'sent' AND delivered_at >= ? AND delivered_at < ?")
    .get(new Date(day.start).toISOString(), new Date(day.end).toISOString()) as { sent: number }).sent }));
  return { stats: { ...counts, todaySent: activity[6].sent }, activity };
}
