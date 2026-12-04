"use client";

import {
  Accordion,
  Alert,
  AlertDialog,
  Button,
  Chip,
  Description,
  Drawer,
  FieldError,
  Form,
  Input,
  Label,
  ListBox,
  NumberField,
  ProgressBar,
  Select,
  Surface,
  TextArea,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  toast,
} from "@heroui/react";
import { Segment } from "@heroui-pro/react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  DEFAULT_REMINDER_BODY,
  REMINDER_CONTENT_MAX_BYTES,
  reminderContentBytes,
} from "@/lib/contracts";
import {
  DEFAULT_SETTINGS,
  SCHEDULE_TIME_ZONE,
  type AppSettings,
  type Channel,
  type RecurrencePreset,
  type Task,
} from "@/lib/types";
import {
  api,
  clientPresetCron,
  duplicateStart,
  errorMessage,
  formatTime,
  localInputValue,
  toOffsetDateTime,
  createIdempotencyKey,
} from "@/lib/ui";
import { DateOnlyField, DateTagInput, DateTimeField } from "./calendar-field";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";
import { TimeZonePicker } from "./time-zone-picker";
import { useUnsavedGuard } from "./use-unsaved";

export type TaskEditorState =
  | { mode: "create" }
  | { mode: "edit"; task: Task }
  | { mode: "duplicate"; task: Task };

type EndMode = "never" | "afterCount" | "onDate";

interface TaskFormDraft {
  name: string;
  description: string;
  wallStart: string;
  preset: RecurrencePreset;
  cron: string;
  endMode: EndMode;
  repeatCount: number;
  endDate: string;
  timeZone: string;
  deviceId: string;
  skipDates: string[];
  includeDates: string[];
  maxLatenessMinutes: string;
  group: string;
  sound: string;
  icon: string;
}

const PRESETS: RecurrencePreset[] = ["once", "daily", "weekdays", "weekly", "monthly", "custom"];

function buildInitialDraft(state: TaskEditorState | null, suffix: string): TaskFormDraft {
  const defaultWall = localInputValue(new Date(Date.now() + 10 * 60_000), SCHEDULE_TIME_ZONE);
  if (!state || state.mode === "create") {
    return {
      name: "",
      description: "",
      wallStart: defaultWall,
      preset: "once",
      cron: clientPresetCron("once", defaultWall) || "0 9 * * *",
      endMode: "never",
      repeatCount: 5,
      endDate: "",
      timeZone: SCHEDULE_TIME_ZONE,
      deviceId: "default",
      skipDates: [],
      includeDates: [],
      maxLatenessMinutes: "",
      group: "",
      sound: "",
      icon: "",
    };
  }

  const task = state.task;
  const tz = task.timeZone || SCHEDULE_TIME_ZONE;
  const wallStart =
    state.mode === "duplicate"
      ? duplicateStart(task)
      : localInputValue(new Date(task.startsAt), tz) || defaultWall;

  const endMode: EndMode =
    task.endDate !== null ? "onDate" : task.repeatCount !== null ? "afterCount" : "never";

  return {
    name: state.mode === "duplicate" ? `${task.name}${suffix}`.slice(0, 80) : task.name,
    description: task.description,
    wallStart,
    preset: task.preset,
    cron: task.preset === "custom" ? task.cron : clientPresetCron(task.preset, wallStart) || task.cron,
    endMode,
    repeatCount: task.repeatCount ?? 5,
    endDate: task.endDate ?? "",
    timeZone: tz,
    deviceId: task.deviceId || "default",
    skipDates: [...task.skipDates],
    includeDates: [...task.includeDates],
    maxLatenessMinutes: task.maxLatenessMinutes !== null ? String(task.maxLatenessMinutes) : "",
    group: task.notification?.group ?? "",
    sound: task.notification?.sound ?? "",
    icon: task.notification?.icon ?? "",
  };
}

export function TaskEditor({
  editorState,
  onClose,
  onSaved,
  onOpenChannelSettings,
}: {
  editorState: TaskEditorState | null;
  onClose: () => void;
  onSaved: () => void;
  onOpenChannelSettings: () => void;
}) {
  const editorKey = editorState
    ? editorState.mode === "create"
      ? "create"
      : `${editorState.mode}:${editorState.task.id}:${editorState.task.revision}`
    : "closed";

  return (
    <TaskEditorInner
      key={editorKey}
      editorState={editorState}
      onClose={onClose}
      onOpenChannelSettings={onOpenChannelSettings}
      onSaved={onSaved}
    />
  );
}

function TaskEditorInner({
  editorState,
  onClose,
  onSaved,
  onOpenChannelSettings,
}: {
  editorState: TaskEditorState | null;
  onClose: () => void;
  onSaved: () => void;
  onOpenChannelSettings: () => void;
}) {
  const { locale, t, tx } = useTranslations();
  const isOpen = editorState !== null;
  const editingTask = editorState?.mode === "edit" ? editorState.task : null;

  const [initialDraft] = useState<TaskFormDraft>(() =>
    buildInitialDraft(editorState, t("reminder.duplicateSuffix")),
  );
  const [draft, setDraft] = useState<TaskFormDraft>(initialDraft);
  const [baselineJson, setBaselineJson] = useState(() =>
    editorState ? JSON.stringify(initialDraft) : "",
  );
  const [channels, setChannels] = useState<Channel[]>([]);
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const [previewDates, setPreviewDates] = useState<string[]>([]);
  const [previewError, setPreviewError] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [idempotencyKey] = useState<string>(() => createIdempotencyKey());
  const idempotencyKeyRef = useRef<string>(idempotencyKey);

  // Fetch channels & global settings while open
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    Promise.all([
      api<{ channels: Channel[] }>("/api/channels"),
      api<{ settings: AppSettings }>("/api/settings"),
    ])
      .then(([channelRes, settingsRes]) => {
        if (cancelled) return;
        setChannels(channelRes.channels);
        setAppSettings(settingsRes.settings);
      })
      .catch(() => {
        // Non-fatal fallback to defaults
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const isDirty = isOpen && baselineJson !== "" && JSON.stringify(draft) !== baselineJson;
  useUnsavedGuard("task-editor", isDirty);

  const resolvedCron =
    draft.preset === "custom" ? draft.cron : clientPresetCron(draft.preset, draft.wallStart) || draft.cron;

  const byteCount = useMemo(
    () => reminderContentBytes(draft.name, draft.description),
    [draft.name, draft.description],
  );
  const byteRatio = Math.min(100, Math.round((byteCount / REMINDER_CONTENT_MAX_BYTES) * 100));
  const bytesExceeded = byteCount > REMINDER_CONTENT_MAX_BYTES;

  const compiledPayload = useMemo(() => {
    const startsAt = toOffsetDateTime(draft.wallStart, draft.timeZone, editingTask?.startsAt);
    if (!startsAt) return null;

    const repeatCount =
      draft.preset === "once"
        ? 1
        : draft.endMode === "afterCount"
          ? draft.repeatCount
          : null;
    const endDate =
      draft.preset === "once"
        ? null
        : draft.endMode === "onDate" && draft.endDate
          ? draft.endDate
          : null;

    const lateness = draft.maxLatenessMinutes.trim()
      ? Number(draft.maxLatenessMinutes.trim())
      : null;

    const notification: Record<string, string> = {};
    if (draft.sound.trim()) notification.sound = draft.sound.trim();
    if (draft.group.trim()) notification.group = draft.group.trim();
    if (draft.icon.trim()) notification.icon = draft.icon.trim();

    return {
      name: draft.name.trim() || t("reminder.notificationTitle"),
      description: draft.description,
      startsAt,
      preset: draft.preset,
      cron: resolvedCron.trim(),
      repeatCount,
      endDate,
      timeZone: draft.timeZone,
      maxLatenessMinutes: Number.isSafeInteger(lateness) && (lateness ?? 0) > 0 ? lateness : null,
      deviceId: draft.deviceId || "default",
      notification,
      skipDates: draft.skipDates,
      includeDates: draft.preset === "weekdays" ? draft.includeDates : [],
    };
  }, [draft, editingTask?.startsAt, resolvedCron, t]);

  const previewInputValid = Boolean(
    compiledPayload && compiledPayload.cron && compiledPayload.cron.length >= 9,
  );

  // Debounced schedule preview
  useEffect(() => {
    if (!isOpen || !previewInputValid || !compiledPayload) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setPreviewLoading(true);
      setPreviewError("");
      try {
        const res = await api<{ dates: string[] }>("/api/tasks/preview", {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({
            ...compiledPayload,
            ...(editingTask ? { taskId: editingTask.id } : {}),
          }),
        });
        setPreviewDates(res.dates);
      } catch (err) {
        if (controller.signal.aborted) return;
        setPreviewDates([]);
        setPreviewError(errorMessage(err, locale));
      } finally {
        if (!controller.signal.aborted) setPreviewLoading(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [compiledPayload, editingTask, isOpen, locale, previewInputValid]);

  const effectivePreviewError = !previewInputValid ? t("reminder.noValidStart") : previewError;
  const effectivePreviewDates = previewInputValid ? previewDates : [];

  const selectedChannel = useMemo(() => {
    if (draft.deviceId === "default") return channels.find((c) => c.isDefault) ?? channels[0] ?? null;
    return channels.find((c) => c.id === draft.deviceId) ?? channels[0] ?? null;
  }, [channels, draft.deviceId]);

  const showBarkMissingWarning =
    selectedChannel?.type === "bark" && !selectedChannel.credentialConfigured;

  const displayTimeZone = appSettings.displayTimeZone || SCHEDULE_TIME_ZONE;

  function requestClose() {
    if (isDirty) {
      setConfirmDiscard(true);
    } else {
      onClose();
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitError("");

    if (!draft.name.trim()) {
      setSubmitError(t("reminder.namePlaceholder"));
      return;
    }
    if (bytesExceeded) {
      setSubmitError(t("reminder.contentTooLong", { count: REMINDER_CONTENT_MAX_BYTES }));
      return;
    }
    if (!compiledPayload) {
      setSubmitError(t("reminder.noValidStart"));
      return;
    }

    const payload = { ...compiledPayload, name: draft.name.trim() };

    setSubmitting(true);
    try {
      if (editingTask) {
        await api<{ task: Task }>(`/api/tasks/${encodeURIComponent(editingTask.id)}`, {
          method: "PUT",
          body: JSON.stringify({ ...payload, revision: editingTask.revision }),
        });
        toast.success(t("reminder.updated"));
      } else {
        await api<{ task: Task }>("/api/tasks", {
          method: "POST",
          headers: { "idempotency-key": idempotencyKeyRef.current },
          body: JSON.stringify(payload),
        });
        toast.success(t("reminder.saved"));
      }
      setBaselineJson(JSON.stringify(draft));
      onSaved();
      onClose();
    } catch (err) {
      setSubmitError(errorMessage(err, locale));
    } finally {
      setSubmitting(false);
    }
  }

  const drawerHeading =
    editorState?.mode === "edit"
      ? tx("tasks.editTitle")
      : editorState?.mode === "duplicate"
        ? tx("tasks.duplicateTitle")
        : tx("tasks.createTitle");

  return (
    <>
      <Drawer.Backdrop
        isDismissable={!isDirty}
        isOpen={isOpen}
        onOpenChange={(open) => {
          if (!open) requestClose();
        }}
      >
        <Drawer.Content placement="right">
          <Drawer.Dialog className="rb-drawer-wide rb-drawer-dialog flex h-full flex-col">
            <Drawer.Header>
              <Button
                isIconOnly
                aria-label={t("reminder.closeEditor")}
                className="rb-drawer-close shrink-0"
                size="sm"
                variant="ghost"
                onPress={requestClose}
              >
                <Glyph name="close" size={15} />
              </Button>
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="bg-accent-soft text-accent inline-grid size-8 shrink-0 place-items-center rounded-xl">
                  <Glyph name={editingTask ? "edit" : "plus"} size={16} />
                </span>
                <Drawer.Heading className="truncate text-base font-semibold">
                  {drawerHeading}
                </Drawer.Heading>
              </div>
            </Drawer.Header>

            <Form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
              <Drawer.Body className="flex-1 overflow-y-auto">
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(17rem,0.9fr)]">
                  {/* Left: Main Configuration */}
                  <div className="flex min-w-0 flex-col gap-5">
                    {submitError && (
                      <Alert status="danger">
                        <Alert.Indicator />
                        <Alert.Content>
                          <Alert.Description>{submitError}</Alert.Description>
                        </Alert.Content>
                      </Alert>
                    )}

                    <TextField
                      fullWidth
                      isRequired
                      maxLength={80}
                      name="name"
                      value={draft.name}
                      onChange={(name) => setDraft((prev) => ({ ...prev, name }))}
                    >
                      <Label>{t("reminder.name")}</Label>
                      <Input
                        autoFocus
                        placeholder={t("reminder.namePlaceholder")}
                        variant="secondary"
                      />
                    </TextField>

                    <div className="flex flex-col gap-2">
                      <TextField
                        fullWidth
                        isInvalid={bytesExceeded}
                        maxLength={2000}
                        name="description"
                        value={draft.description}
                        onChange={(description) => setDraft((prev) => ({ ...prev, description }))}
                      >
                        <Label>{t("reminder.content")}</Label>
                        <TextArea
                          placeholder={t("reminder.contentPlaceholderWithDefault", {
                            body: DEFAULT_REMINDER_BODY,
                          })}
                          rows={3}
                          variant="secondary"
                        />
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
                        <div className="flex items-center justify-between">
                          <span className="text-muted text-xs">
                            {tx("tasks.byteBudget", {
                              bytes: byteCount,
                              max: REMINDER_CONTENT_MAX_BYTES,
                            })}
                          </span>
                        </div>
                        <ProgressBar.Track className="h-1">
                          <ProgressBar.Fill />
                        </ProgressBar.Track>
                      </ProgressBar>
                    </div>

                    <DateTimeField
                      label={t("reminder.startTime")}
                      value={draft.wallStart}
                      variant="secondary"
                      onChange={(wallStart) =>
                        setDraft((prev) => ({
                          ...prev,
                          wallStart,
                          cron:
                            prev.preset === "custom"
                              ? prev.cron
                              : clientPresetCron(prev.preset, wallStart) || prev.cron,
                        }))
                      }
                    />

                    <div className="flex flex-col gap-2">
                      <Label>{t("reminder.repeat")}</Label>
                      <ToggleButtonGroup
                        disallowEmptySelection
                        isDetached
                        aria-label={t("reminder.repeat")}
                        className="grid w-full grid-cols-3 gap-1.5"
                        selectedKeys={[draft.preset]}
                        selectionMode="single"
                        onSelectionChange={(keys) => {
                          const selected = keys.values().next().value;
                          if (typeof selected !== "string") return;
                          const preset = selected as RecurrencePreset;
                          setDraft((prev) => ({
                            ...prev,
                            preset,
                            cron:
                              preset === "custom"
                                ? prev.cron
                                : clientPresetCron(preset, prev.wallStart) || prev.cron,
                            includeDates: preset === "weekdays" ? prev.includeDates : [],
                          }));
                        }}
                      >
                        {PRESETS.map((preset) => (
                          <ToggleButton
                            key={preset}
                            className="h-9 w-full min-w-0 justify-center rounded-xl px-2 text-xs font-medium"
                            id={preset}
                            variant="default"
                          >
                            {t(`preset.${preset}`)}
                          </ToggleButton>
                        ))}
                      </ToggleButtonGroup>
                    </div>

                    {draft.preset === "custom" ? (
                      <TextField
                        fullWidth
                        isRequired
                        name="cron"
                        value={draft.cron}
                        onChange={(cron) => setDraft((prev) => ({ ...prev, cron }))}
                      >
                        <Label>{t("reminder.cron")}</Label>
                        <Input className="font-mono" placeholder="0 9 * * 1-5" variant="secondary" />
                        <Description>{tx("tasks.cronHelper")}</Description>
                      </TextField>
                    ) : (
                      <div className="bg-surface-secondary flex items-center justify-between rounded-xl px-3 py-2">
                        <span className="text-muted text-xs">{tx("tasks.cronPresetHint")}</span>
                        <code className="text-foreground font-mono text-xs font-medium">
                          {resolvedCron}
                        </code>
                      </div>
                    )}

                    {draft.preset !== "once" && (
                      <div className="flex flex-col gap-3">
                        <div className="flex flex-col gap-1.5">
                          <Label>{t("reminder.endCondition")}</Label>
                          <Segment
                            className="rb-segment-h9"
                            selectedKey={draft.endMode}
                            onSelectionChange={(key) =>
                              setDraft((prev) => ({ ...prev, endMode: String(key) as EndMode }))
                            }
                          >
                            <Segment.Item id="never">{t("reminder.never")}</Segment.Item>
                            <Segment.Item id="afterCount">{t("reminder.afterCount")}</Segment.Item>
                            <Segment.Item id="onDate">{t("reminder.onDate")}</Segment.Item>
                          </Segment>
                        </div>

                        {draft.endMode === "afterCount" && (
                          <div className="flex flex-col gap-1.5">
                            <Label>{t("reminder.repeatCount")}</Label>
                            <NumberField
                              aria-label={t("reminder.repeatCount")}
                              className="w-40"
                              maxValue={100000}
                              minValue={1}
                              value={draft.repeatCount}
                              variant="secondary"
                              onChange={(value) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  repeatCount: Number.isFinite(value) ? Math.max(1, value) : 1,
                                }))
                              }
                            >
                              <NumberField.Group>
                                <NumberField.DecrementButton />
                                <NumberField.Input />
                                <NumberField.IncrementButton />
                              </NumberField.Group>
                            </NumberField>
                          </div>
                        )}

                        {draft.endMode === "onDate" && (
                          <DateOnlyField
                            label={t("reminder.endDate")}
                            minValue={draft.wallStart.slice(0, 10)}
                            value={draft.endDate}
                            variant="secondary"
                            onChange={(endDate) => setDraft((prev) => ({ ...prev, endDate }))}
                          />
                        )}
                      </div>
                    )}

                    <div className="flex flex-col gap-2">
                      <Select
                        fullWidth
                        selectedKey={draft.deviceId}
                        variant="secondary"
                        onSelectionChange={(key) =>
                          setDraft((prev) => ({ ...prev, deviceId: String(key ?? "default") }))
                        }
                      >
                        <Label>{t("reminder.channel")}</Label>
                        <Select.Trigger>
                          <Select.Value />
                          <Select.Indicator />
                        </Select.Trigger>
                        <Select.Popover>
                          <ListBox>
                            {channels.length === 0 ? (
                              <ListBox.Item id="default" textValue={t("reminder.detail.defaultChannel")}>
                                <div className="flex items-center justify-between gap-2">
                                  <span>{t("reminder.detail.defaultChannel")}</span>
                                  <Chip size="sm" variant="soft">
                                    {t("channel.default")}
                                  </Chip>
                                </div>
                                <ListBox.ItemIndicator />
                              </ListBox.Item>
                            ) : channels.map((channel) => (
                              <ListBox.Item key={channel.id} id={channel.id} textValue={channel.name}>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate">{channel.name}</span>
                                  <Chip color={channel.isDefault ? "accent" : "default"} size="sm" variant="soft">
                                    {channel.isDefault ? t("channel.default") : channel.type === "bark" ? "Bark" : "Ntfy"}
                                  </Chip>
                                </div>
                                <ListBox.ItemIndicator />
                              </ListBox.Item>
                            ))}
                          </ListBox>
                        </Select.Popover>
                      </Select>

                      {showBarkMissingWarning && (
                        <Alert status="warning">
                          <Alert.Indicator />
                          <Alert.Content>
                            <Alert.Description>{t("reminder.barkMissing")}</Alert.Description>
                            <Button
                              className="mt-2"
                              size="sm"
                              variant="outline"
                              onPress={() => {
                                onClose();
                                onOpenChannelSettings();
                              }}
                            >
                              {t("reminder.openSettings")}
                            </Button>
                          </Alert.Content>
                        </Alert>
                      )}
                    </div>

                    <Accordion className="rb-accordion-flush" variant="default">
                      <Accordion.Item id="advanced">
                        <Accordion.Heading>
                          <Accordion.Trigger>
                            <span className="flex items-center gap-2 text-sm font-medium">
                              <Glyph name="sliders" size={15} className="text-muted" />
                              {t("reminder.advanced")}
                            </span>
                            <Accordion.Indicator />
                          </Accordion.Trigger>
                        </Accordion.Heading>
                        <Accordion.Panel>
                          <Accordion.Body className="flex flex-col gap-4 pt-2">
                            <TimeZonePicker
                              id="task-timezone"
                              label={t("reminder.timeZone")}
                              value={draft.timeZone}
                              variant="secondary"
                              onChange={(timeZone) => setDraft((prev) => ({ ...prev, timeZone }))}
                            />

                            <DateTagInput
                              dates={draft.skipDates}
                              label={t("reminder.skipDates")}
                              variant="secondary"
                              onChange={(skipDates) => setDraft((prev) => ({ ...prev, skipDates }))}
                            />

                            {draft.preset === "weekdays" && (
                              <DateTagInput
                                dates={draft.includeDates}
                                label={t("reminder.extraWorkdays")}
                                variant="secondary"
                                onChange={(includeDates) =>
                                  setDraft((prev) => ({ ...prev, includeDates }))
                                }
                              />
                            )}

                            <NumberField
                              fullWidth
                              maxValue={525600}
                              minValue={1}
                              value={
                                draft.maxLatenessMinutes ? Number(draft.maxLatenessMinutes) : undefined
                              }
                              variant="secondary"
                              onChange={(val) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  maxLatenessMinutes: Number.isFinite(val) ? String(val) : "",
                                }))
                              }
                            >
                              <Label>{t("reminder.maxDelay")}</Label>
                              <NumberField.Group>
                                <NumberField.DecrementButton />
                                <NumberField.Input placeholder={t("reminder.detail.unlimited")} />
                                <NumberField.IncrementButton />
                              </NumberField.Group>
                            </NumberField>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <TextField
                                fullWidth
                                maxLength={100}
                                value={draft.group}
                                onChange={(group) => setDraft((prev) => ({ ...prev, group }))}
                              >
                                <Label>{t("reminder.notificationGroup")}</Label>
                                <Input
                                  placeholder={appSettings.group || t("reminder.useGlobal")}
                                  variant="secondary"
                                />
                              </TextField>

                              <TextField
                                fullWidth
                                maxLength={80}
                                value={draft.sound}
                                onChange={(sound) => setDraft((prev) => ({ ...prev, sound }))}
                              >
                                <Label>{t("reminder.sound")}</Label>
                                <Input
                                  placeholder={appSettings.sound || t("reminder.useGlobal")}
                                  variant="secondary"
                                />
                              </TextField>
                            </div>

                            <TextField
                              fullWidth
                              maxLength={300}
                              value={draft.icon}
                              onChange={(icon) => setDraft((prev) => ({ ...prev, icon }))}
                            >
                              <Label>{t("reminder.detail.icon")}</Label>
                              <Input
                                placeholder={appSettings.icon || "https://…"}
                                type="url"
                                variant="secondary"
                              />
                            </TextField>
                          </Accordion.Body>
                        </Accordion.Panel>
                      </Accordion.Item>
                    </Accordion>
                  </div>

                  {/* Right: Live Notification & Schedule Preview */}
                  <div className="flex min-w-0 flex-col gap-4">
                    <Surface className="flex flex-col gap-2.5 rounded-2xl p-4" variant="secondary">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted text-xs font-medium">
                          {t("reminder.preview")}
                        </span>
                        <Chip size="sm" variant="soft">
                          <Chip.Label>
                            {selectedChannel
                              ? `${selectedChannel.name} (${selectedChannel.type === "bark" ? "Bark" : "Ntfy"})`
                              : t("reminder.detail.defaultChannel")}
                          </Chip.Label>
                        </Chip>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-accent text-xs font-semibold">
                          {draft.group.trim() || appSettings.group || "Rubidium"}
                        </span>
                        <span className="text-muted text-[11px]">
                          {draft.sound.trim() || appSettings.sound || t("reminder.globalSettings")}
                        </span>
                      </div>
                      <p className="text-foreground truncate text-sm font-semibold">
                        {draft.name.trim() || t("reminder.notificationTitle")}
                      </p>
                      <p className="text-muted line-clamp-3 text-xs leading-relaxed">
                        {draft.description.trim() || DEFAULT_REMINDER_BODY}
                      </p>
                    </Surface>

                    <Surface className="flex flex-col gap-3 rounded-2xl p-4" variant="secondary">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-foreground text-xs font-semibold">
                          {t("reminder.schedulePreview")}
                        </span>
                        <span className="text-muted text-[11px]">{displayTimeZone}</span>
                      </div>

                      {editingTask?.status === "paused" && (
                        <p className="text-warning text-xs">{t("reminder.noCatchUpOnPause")}</p>
                      )}

                      {previewLoading ? (
                        <p className="text-muted py-4 text-center text-xs">
                          {t("reminder.calculating")}
                        </p>
                      ) : effectivePreviewError ? (
                        <Alert status="warning">
                          <Alert.Indicator />
                          <Alert.Content>
                            <Alert.Description className="text-xs">
                              {effectivePreviewError}
                            </Alert.Description>
                          </Alert.Content>
                        </Alert>
                      ) : effectivePreviewDates.length === 0 ? (
                        <p className="text-muted py-4 text-center text-xs">
                          {t("reminder.noOccurrences")}
                        </p>
                      ) : (
                        <ol className="divide-separator/70 flex flex-col divide-y">
                          {effectivePreviewDates.slice(0, 8).map((iso, index) => (
                            <li
                              key={`${iso}-${index}`}
                              className="flex items-center justify-between gap-2 py-2 text-xs first:pt-0 last:pb-0"
                            >
                              <span className="text-muted font-mono tabular-nums">
                                #{index + 1}
                              </span>
                              <time className="text-foreground font-medium tabular-nums">
                                {formatTime(iso, { timeZone: displayTimeZone }, locale)}
                              </time>
                            </li>
                          ))}
                        </ol>
                      )}
                    </Surface>
                  </div>
                </div>
              </Drawer.Body>

              <Drawer.Footer className="flex items-center justify-end gap-2">
                <Button variant="outline" onPress={requestClose}>
                  {t("common.cancel")}
                </Button>
                <Button isPending={submitting} type="submit" variant="primary">
                  {editingTask ? t("reminder.saveChanges") : t("reminder.create")}
                </Button>
              </Drawer.Footer>
            </Form>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>

      <AlertDialog.Backdrop isOpen={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning" />
              <AlertDialog.Heading>{t("reminder.discardTitle")}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">
                {t("reminder.discardDescription")}
              </p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="outline" onPress={() => setConfirmDiscard(false)}>
                {t("common.continueEditing")}
              </Button>
              <Button
                variant="danger"
                onPress={() => {
                  setConfirmDiscard(false);
                  onClose();
                }}
              >
                {t("common.discard")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </>
  );
}
