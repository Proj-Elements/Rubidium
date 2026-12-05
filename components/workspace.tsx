"use client";

import { Alert, Button, Spinner, Toast } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Locale } from "@/lib/i18n";
import { SCHEDULE_TIME_ZONE, type AppSettings, type Task } from "@/lib/types";
import { api, errorMessage } from "@/lib/ui";
import { AppShell } from "./app-shell";
import { CommandPalette } from "./command-palette";
import { Gate, type SessionState } from "./gate";
import { LocaleProvider, useTranslations } from "./locale-provider";
import { ReminderDetails } from "./reminder-details";
import { TaskEditor, type TaskEditorState } from "./task-editor";
import { ThemeProvider } from "./theme-provider";
import { UnsavedProvider, useNavigationGuard } from "./use-unsaved";
import { WorkspaceContext, type WorkspaceContextValue } from "./workspace-context";

function WorkspaceInner({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { locale, t } = useTranslations();
  const { guardNavigation } = useNavigationGuard();

  const [session, setSession] = useState<SessionState | null>(null);
  const [sessionError, setSessionError] = useState("");
  const [displayTimeZone, setDisplayTimeZone] = useState(SCHEDULE_TIME_ZONE);
  const [editorState, setEditorState] = useState<TaskEditorState | null>(null);
  const editorInstanceId = useRef(0);
  const [detailTask, setDetailTask] = useState<Task | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);

  const loadSession = useCallback(async () => {
    setSessionError("");
    try {
      const next = await api<SessionState>("/api/session");
      setSession(next);
    } catch (err) {
      setSessionError(errorMessage(err, locale));
    }
  }, [locale]);

  useEffect(() => {
    let cancelled = false;
    api<SessionState>("/api/session")
      .then((next) => {
        if (!cancelled) {
          setSession(next);
          setSessionError("");
        }
      })
      .catch((err) => {
        if (!cancelled) setSessionError(errorMessage(err, locale));
      });
    return () => {
      cancelled = true;
    };
  }, [locale]);

  useEffect(() => {
    const onUnauthorized = () => {
      setEditorState(null);
      setDetailTask(null);
      setCommandOpen(false);
      setSession((prev) =>
        prev ? { ...prev, authenticated: false } : null,
      );
      void loadSession();
    };
    window.addEventListener("rubidium:unauthorized", onUnauthorized);
    return () => window.removeEventListener("rubidium:unauthorized", onUnauthorized);
  }, [loadSession]);

  useEffect(() => {
    if (!session?.authenticated) return;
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
  }, [session?.authenticated]);

  const notifyChange = useCallback(() => {
    window.dispatchEvent(new Event("rubidium:tasks-changed"));
  }, []);

  const refreshWorkspace = useCallback(() => {
    setIsSyncing(true);
    notifyChange();
    setTimeout(() => setIsSyncing(false), 600);
  }, [notifyChange]);

  const handleSignOut = useCallback(async () => {
    await api<{ authenticated: boolean }>("/api/session", { method: "DELETE" });
    setEditorState(null);
    setDetailTask(null);
    setCommandOpen(false);
    await loadSession();
  }, [loadSession]);

  const openNewReminder = useCallback(() => {
    const nextState: TaskEditorState = { mode: "create", instanceId: ++editorInstanceId.current };
    guardNavigation(() => setEditorState(nextState));
  }, [guardNavigation]);
  const openEditReminder = useCallback((task: Task) => {
    guardNavigation(() => setEditorState({ mode: "edit", task }));
  }, [guardNavigation]);
  const openDuplicateReminder = useCallback((task: Task) => {
    guardNavigation(() => setEditorState({ mode: "duplicate", task }));
  }, [guardNavigation]);

  const contextValue = useMemo<WorkspaceContextValue>(
    () => ({
      openNewReminder,
      openEditReminder,
      openDuplicateReminder,
      openReminderDetails: (task) => setDetailTask(task),
      openCommandPalette: () => setCommandOpen(true),
      refreshWorkspace,
      notifyChange,
    }),
    [notifyChange, openDuplicateReminder, openEditReminder, openNewReminder, refreshWorkspace],
  );

  if (sessionError && !session) {
    return (
      <div className="bg-background flex min-h-dvh items-center justify-center p-6">
        <div className="w-full max-w-md">
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{t("common.workspaceUnavailable")}</Alert.Title>
              <Alert.Description>{sessionError}</Alert.Description>
              <Button className="mt-3" size="sm" variant="primary" onPress={loadSession}>
                {t("common.retry")}
              </Button>
            </Alert.Content>
          </Alert>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="bg-background flex min-h-dvh flex-col items-center justify-center gap-3 p-6">
        <Spinner size="md" />
        <span className="text-muted text-sm">{t("common.openingWorkspace")}</span>
      </div>
    );
  }

  if (!session.authenticated) {
    return <Gate session={session} onAuthenticated={loadSession} />;
  }

  return (
    <WorkspaceContext.Provider value={contextValue}>
      <AppShell
        isSyncing={isSyncing}
        onNewReminder={contextValue.openNewReminder}
        onOpenCommandPalette={contextValue.openCommandPalette}
        onRefresh={refreshWorkspace}
        onSignOut={handleSignOut}
      >
        {children}
      </AppShell>

      <TaskEditor
        editorState={editorState}
        onClose={() => setEditorState(null)}
        onOpenChannelSettings={() => guardNavigation(() => {
          setEditorState(null);
          router.push("/settings?tab=channels");
        })}
        onSaved={notifyChange}
      />

      <ReminderDetails
        displayTimeZone={displayTimeZone}
        task={detailTask}
        onChanged={notifyChange}
        onClose={() => setDetailTask(null)}
        onDuplicate={contextValue.openDuplicateReminder}
        onEdit={contextValue.openEditReminder}
      />

      <CommandPalette
        isOpen={commandOpen}
        onNewReminder={contextValue.openNewReminder}
        onOpenChange={setCommandOpen}
        onRefresh={refreshWorkspace}
      />
    </WorkspaceContext.Provider>
  );
}

export function Workspace({
  initialLocale,
  children,
}: {
  initialLocale: Locale;
  children: ReactNode;
}) {
  return (
    <LocaleProvider locale={initialLocale}>
      <ThemeProvider>
        <Toast.Provider placement="bottom end" />
        <UnsavedProvider>
          <WorkspaceInner>{children}</WorkspaceInner>
        </UnsavedProvider>
      </ThemeProvider>
    </LocaleProvider>
  );
}
