import { expect, test, type Page } from "@playwright/test";
import { SCHEDULE_TIME_ZONE, type Dashboard, type Task } from "../../lib/types";
import { localDateValue, toOffsetDateTime, validApiPayload } from "../../lib/ui";

test.use({ actionTimeout: 5_000 });

interface UpcomingResponse {
  items: Array<{ taskId: string; occurrenceAt: string; name: string }>;
  total: number;
  next: { taskId: string; occurrenceAt: string } | null;
}

async function removeFixtureTasks(page: Page, ids: string[]) {
  if (!ids.length) return;
  const readFixtures = async () => {
    const response = await page.request.get("/api/tasks");
    expect(response.status()).toBe(200);
    const { tasks } = (await response.json()) as { tasks: Task[] };
    return tasks.filter((task) => ids.includes(task.id));
  };

  for (const task of await readFixtures()) {
    if (task.status === "archived") continue;
    const archived = await page.request.delete(`/api/tasks/${encodeURIComponent(task.id)}`, {
      headers: { "if-match": String(task.revision) },
    });
    expect(archived.status()).toBe(200);
  }
  for (const task of await readFixtures()) {
    expect(task.status).toBe("archived");
    const deleted = await page.request.delete(
      `/api/tasks/${encodeURIComponent(task.id)}?permanent=1`,
      { headers: { "if-match": String(task.revision) } },
    );
    expect(deleted.status()).toBe(200);
    expect(await deleted.json()).toEqual({ deleted: true });
  }
}

async function openAgendaWithTask(page: Page, date: string, candidates: Task[]) {
  await page.getByRole("radio", { name: new RegExp(`^${date}，`) }).click();
  const waitForUpcoming = () => page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === "GET"
      && url.pathname === "/api/upcoming" && url.searchParams.get("date") === date;
  });
  let upcomingResponse = waitForUpcoming();
  await page.getByRole("button", { name: "查看完整排期", exact: true }).click();
  const agenda = page.getByRole("dialog", { name: `${date} 排期`, exact: true });
  await expect(agenda).toBeVisible();

  while (true) {
    const response = await upcomingResponse;
    expect(response.status()).toBe(200);
    const upcoming = (await response.json()) as UpcomingResponse;
    const task = candidates.find((candidate) =>
      upcoming.items.some((item) => item.taskId === candidate.id),
    );
    if (task) {
      expect(upcoming.items).toContainEqual({
        taskId: task.id, name: task.name, occurrenceAt: task.nextRunAt,
      });
      const row = agenda.getByRole("row").filter({
        has: page.getByText(task.name, { exact: true }),
      });
      await expect(row).toBeVisible();
      return { agenda, row, task };
    }
    expect(upcoming.next, "The full agenda must include an omitted fixture task").not.toBeNull();
    upcomingResponse = waitForUpcoming();
    await agenda.getByRole("button", { name: "下一页", exact: true }).click();
  }
}

test("agenda lookup opens an omitted task's full details and handles a late permanent deletion", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByLabel("访问密码").fill("browser-regression-password");
  await page.getByRole("button", { name: "进入工作空间", exact: true }).click();
  await expect(page.getByRole("heading", { name: "提醒概览", exact: true })).toBeVisible();

  const fixtures: Task[] = [];
  try {
    const initialResponse = await page.request.get("/api/overview");
    expect(initialResponse.status()).toBe(200);
    const initialOverview = (await initialResponse.json()) as Dashboard;
    const timeZone = initialOverview.displayTimeZone ?? SCHEDULE_TIME_ZONE;
    const date = localDateValue(new Date(Date.now() + 2 * 86_400_000), timeZone);
    const prefix = `Agenda ${test.info().project.name} ${Date.now()}`;

    for (let index = 0; index < 6; index += 1) {
      const created = await page.request.post("/api/tasks", {
        data: {
          name: `${prefix} ${index + 1}`,
          description: `Complete agenda detail for fixture ${index + 1}.`,
          startsAt: toOffsetDateTime(`${date}T12:${String(index).padStart(2, "0")}`, timeZone),
          timeZone,
          preset: "once",
          cron: `${index} 12 * * *`,
          repeatCount: 1,
          endDate: null,
          maxLatenessMinutes: 45,
          notification: { sound: "alarm", group: `Agenda fixture ${index + 1}` },
        },
      });
      expect(created.status()).toBe(201);
      const { task } = (await created.json()) as { task: Task };
      fixtures.push(task);
    }
    expect(new Set(fixtures.map((task) => task.id)).size).toBe(6);

    const overviewResponse = page.waitForResponse((response) =>
      response.request().method() === "GET" && new URL(response.url()).pathname === "/api/overview",
    );
    await page.reload();
    const response = await overviewResponse;
    expect(response.status()).toBe(200);
    const overview = (await response.json()) as Dashboard;
    expect(overview.forecastTruncated).toBe(false);
    const sampledDay = overview.upcoming.filter((item) =>
      localDateValue(new Date(item.occurrenceAt), timeZone) === date,
    );
    expect(sampledDay).toHaveLength(4);
    expect(overview.upcomingDays.find((day) => day.date === date)?.hidden).toBeGreaterThanOrEqual(2);
    const omitted = fixtures.filter((task) =>
      !overview.tasks.some((sampled) => sampled.id === task.id)
      && !sampledDay.some((item) => item.taskId === task.id),
    );
    expect(omitted.length).toBeGreaterThanOrEqual(2);

    const selected = await openAgendaWithTask(page, date, omitted);
    const taskPath = `/api/tasks/${encodeURIComponent(selected.task.id)}`;
    const waitForLookup = () => page.waitForResponse((lookup) =>
      lookup.request().method() === "GET" && new URL(lookup.url()).pathname === taskPath,
    );
    const details = page.getByRole("dialog", { name: selected.task.name, exact: true });

    await test.step("clicking the unsampled agenda row opens its complete task details", async () => {
      const lookupResponse = waitForLookup();
      await selected.row.click();
      const lookup = await lookupResponse;
      expect(lookup.status()).toBe(200);
      const payload = await lookup.json();
      expect(validApiPayload(taskPath, payload)).toBe(true);
      expect(payload).toEqual({ task: selected.task });
      await expect(details).toBeVisible();
      await expect(details.getByRole("heading", { name: selected.task.name, exact: true })).toBeVisible();
      await expect(details.getByText(selected.task.description, { exact: true })).toBeVisible();
      await expect(selected.agenda).toBeHidden();
      await details.getByRole("button", { name: "关闭提醒详情", exact: true }).click();
      await expect(details).toBeHidden();
    });

    await test.step("a task deleted after the agenda loads shows its lookup error", async () => {
      const stale = await openAgendaWithTask(page, date, [selected.task]);
      await removeFixtureTasks(page, [stale.task.id]);
      await expect(stale.row).toBeVisible();
      const lookupResponse = waitForLookup();
      await stale.row.click();
      const lookup = await lookupResponse;
      expect(lookup.status()).toBe(404);
      expect(await lookup.json()).toMatchObject({ error: "任务不存在" });
      await expect(stale.agenda).toBeVisible();
      await expect(stale.agenda.getByText("任务不存在", { exact: true })).toBeVisible();
      await expect(details).toBeHidden();
      await stale.agenda.getByRole("button", { name: "关闭", exact: true }).click();
      await expect(stale.agenda).toBeHidden();
    });
  } finally {
    await removeFixtureTasks(page, fixtures.map((task) => task.id));
  }
});
