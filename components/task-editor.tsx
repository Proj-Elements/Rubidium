"use client";

import { Alert, AlertDialog, Button, Drawer, Form, toast } from "@heroui/react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { REMINDER_CONTENT_MAX_BYTES, reminderContentBytes } from "@/lib/contracts";
import {
  buildTaskDraft,
  buildTaskPayload,
  updateTaskDraft,
  type TaskEditorState,
  type TaskFormDraft,
} from "@/lib/task-draft";
import { DEFAULT_SETTINGS, type AppSettings, type Channel, type Task } from "@/lib/types";
import { api, createIdempotencyKey, errorMessage } from "@/lib/ui";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";
import { ChannelField } from "./task-editor/channel-field";
import { ContentFields } from "./task-editor/content-fields";
import { PolicyFields } from "./task-editor/policy-fields";
import { TaskEditorPreview } from "./task-editor/preview";
import { ScheduleFields } from "./task-editor/schedule-fields";
import { useSchedulePreview } from "./task-editor/use-schedule-preview";
import { useUnsavedGuard } from "./use-unsaved";

export type { TaskEditorState } from "@/lib/task-draft";

interface TaskEditorProps {
  editorState: TaskEditorState | null;
  onClose: () => void;
  onSaved: () => void;
  onOpenChannelSettings: () => void;
}

export function TaskEditor({ editorState, ...actions }: TaskEditorProps) {
  const editorKey = editorState
    ? editorState.mode === "create"
      ? `create:${editorState.instanceId ?? 0}`
      : `${editorState.mode}:${editorState.task.id}:${editorState.task.revision}`
    : "closed";

  return <TaskEditorInner key={editorKey} editorState={editorState} {...actions} />;
}

function TaskEditorInner({ editorState, onClose, onSaved, onOpenChannelSettings }: TaskEditorProps) {
  const { locale, t, tx } = useTranslations();
  const isOpen = editorState !== null;
  const editingTask = editorState?.mode === "edit" ? editorState.task : null;

  const [initialDraft] = useState<TaskFormDraft>(() =>
    buildTaskDraft(editorState, t("reminder.duplicateSuffix"), new Date()),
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
  const [idempotencyKey] = useState<string>(() => createIdempotencyKey());
  const idempotencyKeyRef = useRef<string>(idempotencyKey);

  const updateDraft = useCallback((patch: Partial<TaskFormDraft>) => {
    setDraft((current) => updateTaskDraft(current, patch));
  }, []);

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
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const isDirty = isOpen && baselineJson !== "" && JSON.stringify(draft) !== baselineJson;
  useUnsavedGuard("task-editor", isDirty);

  const byteCount = useMemo(
    () => reminderContentBytes(draft.name, draft.description),
    [draft.name, draft.description],
  );
  const endDateError = draft.preset !== "once" && draft.endMode === "onDate" && !draft.endDate
    ? t("reminder.endDateRequired")
    : "";
  const compiledPayload = useMemo(
    () => buildTaskPayload(draft, t("reminder.notificationTitle"), editingTask?.startsAt),
    [draft, editingTask?.startsAt, t],
  );
  const schedule = useSchedulePreview(compiledPayload, isOpen, editingTask?.id, endDateError);
  const selectedChannel = useMemo(() => {
    if (draft.deviceId === "default") return channels.find((channel) => channel.isDefault) ?? channels[0] ?? null;
    return channels.find((channel) => channel.id === draft.deviceId) ?? channels[0] ?? null;
  }, [channels, draft.deviceId]);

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
    if (byteCount > REMINDER_CONTENT_MAX_BYTES) {
      setSubmitError(t("reminder.contentTooLong", { count: REMINDER_CONTENT_MAX_BYTES }));
      return;
    }
    if (endDateError) {
      setSubmitError(endDateError);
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
    } catch (error) {
      setSubmitError(errorMessage(error, locale));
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
                <Drawer.Heading className="truncate text-base font-semibold">{drawerHeading}</Drawer.Heading>
              </div>
            </Drawer.Header>

            <Form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
              <Drawer.Body className="flex-1 overflow-y-auto">
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(17rem,0.9fr)]">
                  <div className="flex min-w-0 flex-col gap-5">
                    {submitError && (
                      <Alert status="danger">
                        <Alert.Indicator />
                        <Alert.Content>
                          <Alert.Description>{submitError}</Alert.Description>
                        </Alert.Content>
                      </Alert>
                    )}
                    <ContentFields draft={draft} byteCount={byteCount} onChange={updateDraft} />
                    <ScheduleFields draft={draft} endDateError={endDateError} onChange={updateDraft} />
                    <ChannelField
                      draft={draft}
                      onChange={updateDraft}
                      channels={channels}
                      selectedChannel={selectedChannel}
                      onOpenSettings={() => {
                        onOpenChannelSettings();
                      }}
                    />
                    <PolicyFields draft={draft} onChange={updateDraft} appSettings={appSettings} />
                  </div>
                  <TaskEditorPreview
                    draft={draft}
                    appSettings={appSettings}
                    selectedChannel={selectedChannel}
                    schedule={schedule}
                    isPaused={editingTask?.status === "paused"}
                  />
                </div>
              </Drawer.Body>

              <Drawer.Footer className="flex items-center justify-end gap-2">
                <Button variant="outline" onPress={requestClose}>{t("common.cancel")}</Button>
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
              <p className="text-muted text-sm leading-relaxed">{t("reminder.discardDescription")}</p>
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
