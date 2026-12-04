"use client";

import {
  Alert,
  AlertDialog,
  Button,
  Card,
  Chip,
  FieldError,
  Form,
  Input,
  Label,
  Modal,
  Skeleton,
  TextField,
  toast,
} from "@heroui/react";
import { DropZone, EmptyState, ListView } from "@heroui-pro/react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { MessageKey } from "@/lib/i18n";
import { transferPasswordValidationIssue } from "@/lib/password-policy";
import { SCHEDULE_TIME_ZONE } from "@/lib/types";
import { api, errorMessage, formatTime } from "@/lib/ui";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";
import { useResource } from "./use-resource";
import { useWorkspace } from "./workspace-context";

interface AuditEvent {
  id: string;
  action: string;
  target: string;
  createdAt: string;
}

const AUDIT_ACTION_KEYS: Record<string, MessageKey> = {
  "session.create": "audit.sessionCreate",
  "session.logout": "audit.sessionLogout",
  "settings.update": "audit.settingsUpdate",
  "history.prune": "audit.historyPrune",
  "task.create": "audit.taskCreate",
  "task.update": "audit.taskUpdate",
  "task.restore": "audit.taskRestore",
  "task.active": "audit.taskActive",
  "task.paused": "audit.taskPaused",
  "task.archive": "audit.taskArchive",
  "task.delete": "audit.taskDelete",
  "delivery.retry": "audit.deliveryRetry",
  "delivery.cancel": "audit.deliveryCancel",
  "delivery.edit": "audit.deliveryEdit",
  "channel.create": "audit.channelCreate",
  "channel.update": "audit.channelUpdate",
  "channel.delete": "audit.channelDelete",
  "security.password.change": "audit.passwordChange",
  "security.token.create": "audit.tokenCreate",
  "security.token.revoke": "audit.tokenRevoke",
  "security.session.revoke": "audit.sessionRevoke",
  "data.import": "audit.dataImport",
  "device.create": "audit.deviceCreate",
  "device.update": "audit.deviceUpdate",
  "device.delete": "audit.deviceDelete",
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DataTransfer({
  displayTimeZone = SCHEDULE_TIME_ZONE,
}: {
  displayTimeZone?: string;
}) {
  const router = useRouter();
  const { locale, t, tx } = useTranslations();
  const { notifyChange } = useWorkspace();

  const {
    data: auditData,
    error: auditError,
    isLoading: auditLoading,
    refresh: refreshAudit,
  } = useResource<{ events: AuditEvent[] }>("/api/audit", 0, true);

  // Export Modal
  const [exportOpen, setExportOpen] = useState(false);
  const [exportPassphrase, setExportPassphrase] = useState("");
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);

  // Import Flow
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importEnvelope, setImportEnvelope] = useState<unknown>(null);
  const [importPassphrase, setImportPassphrase] = useState("");
  const [importError, setImportError] = useState("");
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [importing, setImporting] = useState(false);

  // Audit Details Modal
  const [selectedAudit, setSelectedAudit] = useState<AuditEvent | null>(null);

  const exportIssue =
    exportPassphrase.length > 0 ? transferPasswordValidationIssue(exportPassphrase) : null;

  async function handleExport(event: FormEvent) {
    event.preventDefault();
    setExportError("");
    const issue = transferPasswordValidationIssue(exportPassphrase);
    if (issue) {
      setExportError(t(issue));
      return;
    }

    setExporting(true);
    try {
      const envelope = await api<Record<string, unknown>>("/api/data/export", {
        method: "POST",
        body: JSON.stringify({ passphrase: exportPassphrase }),
      });
      const blob = new Blob([JSON.stringify(envelope, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const link = document.createElement("a");
      link.href = url;
      link.download = t("transfer.exportedFileName", { timestamp: stamp });
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success(t("transfer.exported"));
      setExportPassphrase("");
      setExportOpen(false);
    } catch (err) {
      setExportError(errorMessage(err, locale));
    } finally {
      setExporting(false);
    }
  }

  async function selectImportFile(file: File) {
    setImportError("");
    if (file.size > 60 * 1024 * 1024) {
      setImportError(t("errors.requestTooLarge"));
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      setImportFile(file);
      setImportEnvelope(parsed);
    } catch {
      setImportFile(null);
      setImportEnvelope(null);
      setImportError(t("errors.decryptFailed"));
    }
  }

  function handleImportContinue(event: FormEvent) {
    event.preventDefault();
    setImportError("");
    if (!importFile || !importEnvelope) {
      setImportError(t("transfer.file"));
      return;
    }
    if (!importPassphrase.trim()) {
      setImportError(t("transfer.encryptionPasswordRequired"));
      return;
    }
    setConfirmReplaceOpen(true);
  }

  async function handleImportConfirm() {
    if (!importEnvelope) return;
    setImporting(true);
    setImportError("");
    try {
      await api<{ imported: boolean }>("/api/data/import", {
        method: "POST",
        body: JSON.stringify({
          passphrase: importPassphrase,
          envelope: importEnvelope,
        }),
      });
      toast.success(t("audit.dataImport"));
      setConfirmReplaceOpen(false);
      setImportOpen(false);
      setImportFile(null);
      setImportEnvelope(null);
      setImportPassphrase("");
      notifyChange();
      router.push("/");
    } catch (err) {
      setConfirmReplaceOpen(false);
      setImportError(errorMessage(err, locale));
    } finally {
      setImporting(false);
    }
  }

  const events = auditData?.events ?? [];

  return (
    <div className="flex flex-col gap-6">
      {/* Encrypted Backup & Restore */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card className="flex flex-col justify-between gap-4 rounded-2xl p-6">
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2.5">
              <span className="bg-accent-soft text-accent inline-grid size-9 place-items-center rounded-xl">
                <Glyph name="arrowDown" size={17} />
              </span>
              <Card.Title className="text-base font-semibold">{t("transfer.export")}</Card.Title>
            </div>
            <Card.Description className="text-muted text-sm leading-relaxed">
              {tx("settings.transferExportDesc")}
            </Card.Description>
          </div>
          <div>
            <Button
              size="sm"
              variant="primary"
              onPress={() => {
                setExportError("");
                setExportPassphrase("");
                setExportOpen(true);
              }}
            >
              <Glyph name="arrowDown" size={14} />
              {t("transfer.export")}
            </Button>
          </div>
        </Card>

        <Card className="flex flex-col justify-between gap-4 rounded-2xl p-6">
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2.5">
              <span className="bg-surface-secondary text-foreground inline-grid size-9 place-items-center rounded-xl">
                <Glyph name="cloudUpload" size={17} />
              </span>
              <Card.Title className="text-base font-semibold">{t("transfer.import")}</Card.Title>
            </div>
            <Card.Description className="text-muted text-sm leading-relaxed">
              {tx("settings.transferImportDesc")}
            </Card.Description>
          </div>
          <div>
            <Button
              size="sm"
              variant="outline"
              onPress={() => {
                setImportError("");
                setImportFile(null);
                setImportEnvelope(null);
                setImportPassphrase("");
                setImportOpen(true);
              }}
            >
              <Glyph name="cloudUpload" size={14} />
              {t("transfer.import")}
            </Button>
          </div>
        </Card>
      </div>

      {/* Security Activity Log */}
      <Card className="flex flex-col gap-4 rounded-2xl p-6">
        <Card.Header className="flex flex-row items-center justify-between gap-3 p-0">
          <div>
            <Card.Title className="text-base font-semibold">{t("settings.audit")}</Card.Title>
            <Card.Description className="text-muted text-xs">
              {tx("settings.auditDescription")}
            </Card.Description>
          </div>
          <Button
            isIconOnly
            aria-label={t("nav.refresh")}
            size="sm"
            variant="ghost"
            onPress={() => void refreshAudit()}
          >
            <Glyph name="refresh" size={14} />
          </Button>
        </Card.Header>

        {auditError && (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description>{auditError}</Alert.Description>
            </Alert.Content>
          </Alert>
        )}

        {auditLoading ? (
          <Skeleton className="h-36 w-full rounded-xl" />
        ) : events.length === 0 ? (
          <EmptyState size="sm">
            <EmptyState.Header>
              <EmptyState.Media variant="icon">
                <Glyph name="listCheck" size={18} />
              </EmptyState.Media>
              <EmptyState.Title>{t("settings.auditEmpty")}</EmptyState.Title>
            </EmptyState.Header>
          </EmptyState>
        ) : (
          <ListView
            aria-label={t("settings.auditList")}
            items={events}
            selectionMode="none"
            variant="secondary"
            onAction={(key) => {
              const found = events.find((e) => e.id === String(key));
              if (found) setSelectedAudit(found);
            }}
          >
            {(item) => {
              const key = AUDIT_ACTION_KEYS[item.action];
              const label = key ? t(key) : item.action;
              return (
                <ListView.Item id={item.id} textValue={label}>
                  <ListView.ItemContent>
                    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <ListView.Title className="block min-w-0 truncate">{label}</ListView.Title>
                        <ListView.Description className="block min-w-0 truncate font-mono">
                          {item.target || t("audit.unknownTarget")}
                        </ListView.Description>
                      </div>
                      <Chip size="sm" variant="soft">
                        <Chip.Label className="tabular-nums">
                          {formatTime(item.createdAt, { timeZone: displayTimeZone }, locale)}
                        </Chip.Label>
                      </Chip>
                    </div>
                  </ListView.ItemContent>
                </ListView.Item>
              );
            }}
          </ListView>
        )}
      </Card>

      {/* Export Modal */}
      <Modal.Backdrop isOpen={exportOpen} onOpenChange={setExportOpen}>
        <Modal.Container scroll="inside" size="md">
          <Modal.Dialog>
            <Modal.Header>
              <Modal.Heading>{t("transfer.exportTitle")}</Modal.Heading>
              <Modal.CloseTrigger aria-label={t("transfer.closeExport")} />
            </Modal.Header>
            <Form className="mt-3" onSubmit={handleExport}>
              <Modal.Body className="flex flex-col gap-4">
                {exportError && (
                  <Alert status="danger">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description>{exportError}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}

                <TextField
                  fullWidth
                  isInvalid={Boolean(exportIssue)}
                  isRequired
                  value={exportPassphrase}
                  onChange={setExportPassphrase}
                >
                  <Label>{t("transfer.encryptionPassword")}</Label>
                  <Input
                    autoComplete="new-password"
                    autoFocus
                    placeholder="12–200 chars"
                    type="password"
                    variant="secondary"
                  />
                  {exportIssue && <FieldError>{t(exportIssue)}</FieldError>}
                </TextField>
              </Modal.Body>
              <Modal.Footer>
                <Button variant="outline" onPress={() => setExportOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button isPending={exporting} type="submit" variant="primary">
                  <Glyph name="arrowDown" size={14} />
                  {t("transfer.exportFile")}
                </Button>
              </Modal.Footer>
            </Form>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      {/* Import Modal with HeroUI Pro DropZone */}
      <Modal.Backdrop isOpen={importOpen} onOpenChange={setImportOpen}>
        <Modal.Container scroll="inside" size="md">
          <Modal.Dialog>
            <Modal.Header>
              <Modal.Heading>{t("transfer.importTitle")}</Modal.Heading>
              <Modal.CloseTrigger aria-label={t("transfer.closeImport")} />
            </Modal.Header>
            <Form className="mt-3" onSubmit={handleImportContinue}>
              <Modal.Body className="flex flex-col gap-4">
                {importError && (
                  <Alert status="danger">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description>{importError}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}

                <DropZone className="w-full">
                  <DropZone.Area
                    onDrop={async (event) => {
                      for (const item of event.items) {
                        if (item.kind === "file" && "getFile" in item) {
                          const file = await item.getFile();
                          await selectImportFile(file);
                          break;
                        }
                      }
                    }}
                  >
                    <DropZone.Icon>
                      <Glyph name="cloudUpload" size={22} />
                    </DropZone.Icon>
                    <DropZone.Label>{tx("settings.dropzoneTitle")}</DropZone.Label>
                    <DropZone.Description>{tx("settings.dropzoneDesc")}</DropZone.Description>
                    <DropZone.Trigger>{tx("settings.dropzoneButton")}</DropZone.Trigger>
                  </DropZone.Area>
                  <DropZone.Input
                    accept=".rubidium,.json,application/json"
                    onSelect={(fileList) => {
                      const file = fileList[0];
                      if (file) void selectImportFile(file);
                    }}
                  />

                  {importFile && (
                    <DropZone.FileList>
                      <DropZone.FileItem status="complete">
                        <DropZone.FileFormatIcon color="orange" format="RB" />
                        <DropZone.FileInfo>
                          <DropZone.FileName>{importFile.name}</DropZone.FileName>
                          <DropZone.FileMeta>{formatFileSize(importFile.size)}</DropZone.FileMeta>
                        </DropZone.FileInfo>
                        <DropZone.FileRemoveTrigger
                          aria-label={t("transfer.removeFile")}
                          onPress={() => {
                            setImportFile(null);
                            setImportEnvelope(null);
                          }}
                        />
                      </DropZone.FileItem>
                    </DropZone.FileList>
                  )}
                </DropZone>

                <TextField
                  fullWidth
                  isRequired
                  value={importPassphrase}
                  onChange={setImportPassphrase}
                >
                  <Label>{t("transfer.decryptionPassword")}</Label>
                  <Input
                    autoComplete="current-password"
                    type="password"
                    variant="secondary"
                  />
                </TextField>
              </Modal.Body>
              <Modal.Footer>
                <Button variant="outline" onPress={() => setImportOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button
                  isDisabled={!importFile || !importPassphrase}
                  type="submit"
                  variant="primary"
                >
                  {t("transfer.continueImport")}
                </Button>
              </Modal.Footer>
            </Form>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      {/* Replace Data Confirmation */}
      <AlertDialog.Backdrop isOpen={confirmReplaceOpen} onOpenChange={setConfirmReplaceOpen}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{t("transfer.confirmImportTitle")}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">{t("transfer.replaceWarning")}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="outline" onPress={() => setConfirmReplaceOpen(false)}>
                {t("transfer.returnToImport")}
              </Button>
              <Button isPending={importing} variant="danger" onPress={handleImportConfirm}>
                {t("transfer.importAndReplace")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>

      {/* Audit Detail Modal */}
      <Modal.Backdrop
        isOpen={selectedAudit !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedAudit(null);
        }}
      >
        <Modal.Container size="sm">
          <Modal.Dialog>
            <Modal.Header>
              <Modal.Heading>{t("settings.auditDetails")}</Modal.Heading>
              <Modal.CloseTrigger />
            </Modal.Header>
            {selectedAudit && (
              <Modal.Body className="mt-3 flex flex-col gap-3">
                <div className="text-sm font-semibold">
                  {AUDIT_ACTION_KEYS[selectedAudit.action]
                    ? t(AUDIT_ACTION_KEYS[selectedAudit.action])
                    : selectedAudit.action}
                </div>
                <div className="text-muted text-xs tabular-nums">
                  {formatTime(selectedAudit.createdAt, { timeZone: displayTimeZone }, locale)}
                </div>
                <div className="bg-surface-secondary flex flex-col gap-1.5 rounded-xl p-3">
                  <span className="text-muted text-xs">{t("settings.auditTarget")}</span>
                  <code className="text-foreground font-mono text-xs break-all select-all">
                    {selectedAudit.target || t("audit.unknownTarget")}
                  </code>
                </div>
              </Modal.Body>
            )}
            <Modal.Footer>
              <Button
                size="sm"
                variant="outline"
                onPress={async () => {
                  if (!selectedAudit) return;
                  try {
                    await navigator.clipboard.writeText(selectedAudit.target);
                    toast.success(t("settings.targetCopied"));
                  } catch {
                    toast.danger(t("settings.targetCopyFailed"));
                  }
                }}
              >
                <Glyph name="copy" size={14} />
                {t("settings.copyTarget")}
              </Button>
              <Button size="sm" variant="primary" onPress={() => setSelectedAudit(null)}>
                {t("common.close")}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </div>
  );
}
