"use client";

import { toast } from "@heroui/react";
import { useCallback, useRef, useState } from "react";
import { useTranslations } from "@/components/locale-provider";
import { useWorkspace } from "@/components/workspace-context";
import type { Task } from "@/lib/types";
import { api, errorMessage } from "@/lib/ui";

export type TaskConfirmation =
  | { kind: "archive-one"; task: Task }
  | { kind: "delete-one"; task: Task }
  | { kind: "archive-bulk"; tasks: Task[] }
  | { kind: "delete-bulk"; tasks: Task[] };

type BulkResult = { id: string; success: boolean; error?: string };

export function useTaskActions({
  refresh,
  setSelectedKeys,
}: {
  refresh: () => Promise<void>;
  setSelectedKeys: (keys: Set<string>) => void;
}) {
  const { locale, t } = useTranslations();
  const { notifyChange } = useWorkspace();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<TaskConfirmation | null>(null);

  const mutate = useCallback(async (operation: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await operation();
      notifyChange();
      await refresh();
    } catch (error) {
      toast.danger(errorMessage(error, locale));
    } finally {
      inFlight.current = false;
      setBusy(false);
      setConfirmAction(null);
    }
  }, [locale, notifyChange, refresh]);

  const handleRowStatus = useCallback((task: Task, status: "active" | "paused") => mutate(async () => {
    await api<{ task: Task }>(`/api/tasks/${encodeURIComponent(task.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status, revision: task.revision }),
    });
    toast.success(status === "paused"
      ? t("taskStatus.pausedToast")
      : task.status === "archived" ? t("taskStatus.restored") : t("taskStatus.resumedToast"));
  }), [mutate, t]);

  const bulkMutation = useCallback((targets: Task[], status?: "active" | "paused" | "archived") => {
    if (!targets.length) return Promise.resolve();
    return mutate(async () => {
      const { results } = await api<{ results: BulkResult[] }>("/api/tasks", {
        method: status ? "PATCH" : "DELETE",
        body: JSON.stringify({
          ...(status ? { status } : {}),
          items: targets.map(({ id, revision }) => ({ id, revision })),
        }),
      });
      const targetIds = new Set(targets.map(({ id }) => id));
      if (results.length !== targetIds.size || results.some(({ id }) => !targetIds.has(id))) {
        throw new Error(t("errors.invalidPayload"));
      }
      const failed = results.filter(({ success }) => !success);
      const succeeded = results.length - failed.length;
      if (failed.length) {
        toast.warning(t(status ? "taskStatus.bulkStatusPartial" : "taskStatus.bulkDeletedPartial", {
          success: succeeded, failed: failed.length,
        }));
      } else {
        toast.success(status ? t("taskStatus.bulkDone") : t("taskStatus.bulkDeleted", { count: succeeded }));
      }
      setSelectedKeys(new Set(failed.map(({ id }) => id)));
    });
  }, [mutate, setSelectedKeys, t]);

  const handleBulkStatus = useCallback((targets: Task[], status: "active" | "paused" | "archived") =>
    bulkMutation(targets, status), [bulkMutation]);

  const confirm = useCallback(() => {
    if (!confirmAction) return;
    if (confirmAction.kind === "archive-bulk") return bulkMutation(confirmAction.tasks, "archived");
    if (confirmAction.kind === "delete-bulk") return bulkMutation(confirmAction.tasks);
    const { task } = confirmAction;
    const permanent = confirmAction.kind === "delete-one";
    return mutate(async () => {
      await api(`/api/tasks/${encodeURIComponent(task.id)}${permanent ? "?permanent=1" : ""}`, {
        method: "DELETE",
        headers: { "if-match": String(task.revision) },
      });
      toast.success(t(permanent ? "taskStatus.deleted" : "taskStatus.archivedToast"));
    });
  }, [bulkMutation, confirmAction, mutate, t]);

  return { busy, confirmAction, setConfirmAction, confirm, handleRowStatus, handleBulkStatus };
}
