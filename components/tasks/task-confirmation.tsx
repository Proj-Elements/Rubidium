"use client";

import { AlertDialog, Button } from "@heroui/react";
import { useTranslations } from "@/components/locale-provider";
import type { TaskConfirmation } from "./use-task-actions";

export function TaskConfirmationDialog({ action, busy, onClose, onConfirm }: {
  action: TaskConfirmation | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslations();
  const permanent = action?.kind === "delete-one" || action?.kind === "delete-bulk";
  return (
    <AlertDialog.Backdrop isOpen={action !== null} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <AlertDialog.Container size="sm">
        <AlertDialog.Dialog>
          <AlertDialog.Header>
            <AlertDialog.Icon status={permanent ? "danger" : "warning"} />
            <AlertDialog.Heading>
              {action?.kind === "archive-one" && t("taskStatus.archiveTitle", { name: action.task.name })}
              {action?.kind === "delete-one" && t("taskStatus.deleteTitle", { name: action.task.name })}
              {action?.kind === "archive-bulk" && t("taskStatus.bulkArchiveTitle")}
              {action?.kind === "delete-bulk" && t("taskStatus.bulkDeleteTitle", { count: action.tasks.length })}
            </AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body>
            <p className="text-muted text-sm leading-relaxed">
              {action?.kind === "archive-one" && t("taskStatus.archiveDescription")}
              {action?.kind === "delete-one" && t("taskStatus.deleteDescription")}
              {action?.kind === "archive-bulk" && t("taskStatus.bulkArchiveDescription")}
              {action?.kind === "delete-bulk" && t("taskStatus.bulkDeleteDescription")}
            </p>
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button isDisabled={busy} variant="outline" onPress={onClose}>{t("common.cancel")}</Button>
            <Button isPending={busy} variant={permanent ? "danger" : "primary"} onPress={onConfirm}>
              {action?.kind === "archive-one" && t("taskStatus.archiveConfirm")}
              {action?.kind === "archive-bulk" && t("taskStatus.bulkArchiveConfirm")}
              {permanent && t("taskStatus.delete")}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  );
}
