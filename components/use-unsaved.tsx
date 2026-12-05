"use client";

import { AlertDialog, Button } from "@heroui/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslations } from "./locale-provider";

type UnsavedContextValue = {
  isDirty: boolean;
  setSourceDirty: (sourceId: string, dirty: boolean) => void;
  guardNavigation: (action: () => void) => void;
};

const UnsavedContext = createContext<UnsavedContextValue | null>(null);
const HISTORY_ENTRY_INDEX = "__rubidiumUnsavedHistoryIndex";

function historyEntryIndex(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const index = (value as Record<string, unknown>)[HISTORY_ENTRY_INDEX];
  return Number.isSafeInteger(index) ? Number(index) : null;
}

function withHistoryEntryIndex(value: unknown, index: number): Record<string, unknown> {
  return {
    ...(value && typeof value === "object" && !Array.isArray(value) ? value : {}),
    [HISTORY_ENTRY_INDEX]: index,
  };
}

export function UnsavedProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslations();
  const dirtySources = useRef(new Set<string>());
  const [isDirty, setIsDirty] = useState(false);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  const currentHistoryIndex = useRef<number | null>(null);
  const restoringHistory = useRef<{ from: number; to: number } | null>(null);
  const allowedHistoryTarget = useRef<number | null>(null);

  const setSourceDirty = useCallback((sourceId: string, dirty: boolean) => {
    if (dirty) {
      dirtySources.current.add(sourceId);
    } else {
      dirtySources.current.delete(sourceId);
    }
    setIsDirty(dirtySources.current.size > 0);
  }, []);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    const currentState = window.history.state;
    currentHistoryIndex.current = historyEntryIndex(currentState) ?? 0;
    window.history.replaceState(
      withHistoryEntryIndex(currentState, currentHistoryIndex.current),
      "",
      window.location.href,
    );

    const nativePushState = window.history.pushState;
    const nativeReplaceState = window.history.replaceState;
    window.history.pushState = function (data, unused, url) {
      const current = historyEntryIndex(window.history.state) ?? currentHistoryIndex.current ?? 0;
      const next = current + 1;
      const result = nativePushState.call(this, withHistoryEntryIndex(data, next), unused, url);
      currentHistoryIndex.current = next;
      return result;
    };
    window.history.replaceState = function (data, unused, url) {
      const current = historyEntryIndex(window.history.state) ?? currentHistoryIndex.current ?? 0;
      const result = nativeReplaceState.call(this, withHistoryEntryIndex(data, current), unused, url);
      currentHistoryIndex.current = current;
      return result;
    };

    const onPopState = (event: PopStateEvent) => {
      const target = historyEntryIndex(event.state);
      if (target !== null && target === allowedHistoryTarget.current) {
        allowedHistoryTarget.current = null;
        currentHistoryIndex.current = target;
        return;
      }
      const restoration = restoringHistory.current;
      if (restoration) {
        event.stopImmediatePropagation();
        if (target === restoration.from) {
          restoringHistory.current = null;
          currentHistoryIndex.current = restoration.from;
          setPendingAction(() => () => {
            allowedHistoryTarget.current = restoration.to;
            window.history.go(restoration.to - restoration.from);
          });
          return;
        }
        restoringHistory.current = null;
      }

      const current = currentHistoryIndex.current;
      if (dirtySources.current.size > 0 && current !== null && target !== null && target !== current) {
        event.stopImmediatePropagation();
        restoringHistory.current = { from: current, to: target };
        window.history.go(current - target);
        return;
      }
      if (target !== null) currentHistoryIndex.current = target;
    };
    window.addEventListener("popstate", onPopState, true);

    return () => {
      window.removeEventListener("popstate", onPopState, true);
      window.history.pushState = nativePushState;
      window.history.replaceState = nativeReplaceState;
    };
  }, []);

  const guardNavigation = useCallback((action: () => void) => {
    if (dirtySources.current.size === 0) {
      action();
      return;
    }
    setPendingAction(() => action);
  }, []);

  const value = useMemo<UnsavedContextValue>(
    () => ({ isDirty, setSourceDirty, guardNavigation }),
    [isDirty, setSourceDirty, guardNavigation],
  );

  return (
    <UnsavedContext.Provider value={value}>
      {children}
      <AlertDialog.Backdrop
        isOpen={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null);
        }}
      >
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning" />
              <AlertDialog.Heading>{t("common.discardPrompt")}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">{t("common.leaveWarning")}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="outline" onPress={() => setPendingAction(null)}>
                {t("common.continueEditing")}
              </Button>
              <Button
                variant="danger"
                onPress={() => {
                  const next = pendingAction;
                  setPendingAction(null);
                  next?.();
                }}
              >
                {t("common.leavePage")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </UnsavedContext.Provider>
  );
}

export function useUnsavedGuard(sourceId: string, dirty: boolean) {
  const context = useContext(UnsavedContext);
  if (!context) throw new Error("useUnsavedGuard must be used within UnsavedProvider");

  const { setSourceDirty } = context;

  useEffect(() => {
    setSourceDirty(sourceId, dirty);
    return () => setSourceDirty(sourceId, false);
  }, [sourceId, dirty, setSourceDirty]);
}

export function useNavigationGuard() {
  const context = useContext(UnsavedContext);
  if (!context) throw new Error("useNavigationGuard must be used within UnsavedProvider");
  return context;
}
