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

export function UnsavedProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslations();
  const dirtySources = useRef(new Set<string>());
  const [isDirty, setIsDirty] = useState(false);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);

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
                  dirtySources.current.clear();
                  setIsDirty(false);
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
