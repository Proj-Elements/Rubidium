"use client";

import {
  Alert,
  AlertDialog,
  Button,
  Card,
  Chip,
  Description,
  Drawer,
  Form,
  Input,
  Label,
  Skeleton,
  Switch,
  TextField,
  toast,
} from "@heroui/react";
import { EmptyState, Segment } from "@heroui-pro/react";
import { useState, type FormEvent } from "react";
import type { Channel, ChannelType } from "@/lib/types";
import { api, errorMessage } from "@/lib/ui";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";
import { useResource } from "./use-resource";
import { useUnsavedGuard } from "./use-unsaved";
import { useWorkspace } from "./workspace-context";

interface ChannelDraft {
  name: string;
  type: ChannelType;
  endpoint: string;
  topic: string;
  credential: string;
  clearCredential: boolean;
}

function defaultEndpointFor(type: ChannelType): string {
  return type === "bark" ? "https://api.day.app" : "https://ntfy.sh";
}

function buildChannelDraft(channel: Channel | null): ChannelDraft {
  if (!channel) {
    return {
      name: "",
      type: "bark",
      endpoint: "https://api.day.app",
      topic: "",
      credential: "",
      clearCredential: false,
    };
  }
  return {
    name: channel.name,
    type: channel.type,
    endpoint: channel.endpoint,
    topic: channel.topic,
    credential: "",
    clearCredential: false,
  };
}

export function ChannelManager() {
  const { locale, t, tx } = useTranslations();
  const { notifyChange } = useWorkspace();
  const { data, error, isLoading, refresh } = useResource<{ channels: Channel[] }>(
    "/api/channels",
    0,
    true,
  );

  const [editorTarget, setEditorTarget] = useState<{ mode: "create" } | { mode: "edit"; channel: Channel } | null>(
    null,
  );
  const [draft, setDraft] = useState<ChannelDraft>(() => buildChannelDraft(null));
  const [baselineJson, setBaselineJson] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Channel | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const isEditorOpen = editorTarget !== null;
  const editingChannel = editorTarget?.mode === "edit" ? editorTarget.channel : null;

  function openEditor(target: { mode: "create" } | { mode: "edit"; channel: Channel }) {
    const initial = buildChannelDraft(target.mode === "edit" ? target.channel : null);
    setEditorTarget(target);
    setDraft(initial);
    setBaselineJson(JSON.stringify(initial));
    setSubmitError("");
    setConfirmDiscard(false);
  }

  const isDirty = isEditorOpen && baselineJson !== "" && JSON.stringify(draft) !== baselineJson;
  useUnsavedGuard("channel-editor", isDirty);

  function requestCloseEditor() {
    if (isDirty) setConfirmDiscard(true);
    else setEditorTarget(null);
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setSubmitError("");
    setSubmitting(true);
    try {
      const payload = {
        name: draft.name.trim(),
        type: draft.type,
        endpoint: draft.endpoint.trim(),
        topic: draft.type === "ntfy" ? draft.topic.trim() : "",
        credential: draft.clearCredential ? "" : draft.credential.trim(),
        ...(editingChannel
          ? {
              id: editingChannel.id,
              revision: editingChannel.revision,
              ...(draft.clearCredential ? { clearCredential: true } : {}),
            }
          : {}),
      };

      if (editingChannel) {
        await api<{ channel: Channel }>("/api/channels", {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        toast.success(t("channel.updated"));
      } else {
        await api<{ channel: Channel }>("/api/channels", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        toast.success(t("channel.added"));
      }
      setBaselineJson(JSON.stringify(draft));
      setEditorTarget(null);
      notifyChange();
      await refresh();
    } catch (err) {
      setSubmitError(errorMessage(err, locale));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTest(channel: Channel) {
    setTestingId(channel.id);
    try {
      await api<{ delivered: boolean }>(`/api/channels/${encodeURIComponent(channel.id)}/test`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      toast.success(t("channel.testSent", { name: channel.name }));
    } catch (err) {
      toast.danger(errorMessage(err, locale));
    } finally {
      setTestingId(null);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api<{ deleted: boolean }>(
        `/api/channels?id=${encodeURIComponent(deleteTarget.id)}`,
        {
          method: "DELETE",
          headers: { "if-match": String(deleteTarget.revision) },
        },
      );
      toast.success(t("channel.deleted"));
      setDeleteTarget(null);
      notifyChange();
      await refresh();
    } catch (err) {
      toast.danger(errorMessage(err, locale));
    } finally {
      setDeleting(false);
    }
  }

  const channels = data?.channels ?? [];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-foreground text-base font-semibold">{t("settings.channels")}</h2>
          <p className="text-muted text-xs">{tx("settings.channelDescription")}</p>
        </div>
        <Button size="sm" variant="primary" onPress={() => openEditor({ mode: "create" })}>
          <Glyph name="plus" size={14} />
          {t("channel.add")}
        </Button>
      </div>

      {error && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{error}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Skeleton className="h-40 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      ) : channels.length === 0 ? (
        <EmptyState size="md">
          <EmptyState.Header>
            <EmptyState.Media variant="icon">
              <Glyph name="send" size={22} />
            </EmptyState.Media>
            <EmptyState.Title>{t("channel.empty")}</EmptyState.Title>
            <EmptyState.Description>{tx("settings.channelDescription")}</EmptyState.Description>
          </EmptyState.Header>
          <EmptyState.Content>
            <Button size="sm" variant="primary" onPress={() => openEditor({ mode: "create" })}>
              <Glyph name="plus" size={14} />
              {t("channel.add")}
            </Button>
          </EmptyState.Content>
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {channels.map((channel) => {
            const isHttp = channel.endpoint.toLowerCase().startsWith("http://");
            const missingBarkKey = channel.type === "bark" && !channel.credentialConfigured;

            return (
              <Card key={channel.id} className="justify-between gap-4 p-5">
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="bg-accent-soft text-accent inline-grid size-8 shrink-0 place-items-center rounded-xl">
                        <Glyph name="send" size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-foreground truncate text-sm font-semibold">
                            {channel.name}
                          </h3>
                          {channel.isDefault && (
                            <Chip color="accent" size="sm" variant="soft">
                              <Chip.Label>{t("channel.default")}</Chip.Label>
                            </Chip>
                          )}
                        </div>
                        <span className="text-muted block truncate font-mono text-xs">
                          {channel.endpoint}
                          {channel.type === "ntfy" && channel.topic ? ` · ${channel.topic}` : ""}
                        </span>
                      </div>
                    </div>
                    <Chip className="shrink-0" size="sm" variant="soft">
                      <Chip.Label>{channel.type === "bark" ? "Bark" : "Ntfy"}</Chip.Label>
                    </Chip>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {missingBarkKey ? (
                      <Chip color="warning" size="sm" variant="soft">
                        <Chip.Label>{t("channel.missingKey")}</Chip.Label>
                      </Chip>
                    ) : channel.credentialConfigured ? (
                      <Chip color="success" size="sm" variant="soft">
                        <Chip.Label>{t("channel.credentialsConfigured")}</Chip.Label>
                      </Chip>
                    ) : (
                      <Chip size="sm" variant="soft">
                        <Chip.Label>{t("channel.noToken")}</Chip.Label>
                      </Chip>
                    )}

                    {isHttp && (
                      <Chip color="warning" size="sm" variant="soft">
                        <Chip.Label>{t("channel.httpWarning")}</Chip.Label>
                      </Chip>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <Button
                    isDisabled={missingBarkKey}
                    isPending={testingId === channel.id}
                    size="sm"
                    variant="outline"
                    onPress={() => void handleTest(channel)}
                  >
                    <Glyph name="send" size={13} />
                    {t("channel.test")}
                  </Button>

                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => openEditor({ mode: "edit", channel })}
                    >
                      <Glyph name="edit" size={14} />
                      {tx("channel.editShort")}
                    </Button>
                    {!channel.isDefault && (
                      <Button
                        isIconOnly
                        aria-label={t("channel.deleteNamed", { name: channel.name })}
                        size="sm"
                        variant="danger-soft"
                        onPress={() => setDeleteTarget(channel)}
                      >
                        <Glyph name="trash" size={14} />
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Channel Add/Edit Drawer */}
      <Drawer.Backdrop
        isDismissable={!isDirty}
        isOpen={isEditorOpen}
        onOpenChange={(open) => {
          if (!open) requestCloseEditor();
        }}
      >
        <Drawer.Content placement="right">
          <Drawer.Dialog className="rb-drawer-medium rb-drawer-dialog flex h-full flex-col">
            <Drawer.Header className="!items-center">
              <Button
                isIconOnly
                aria-label={t("channel.closeEditor")}
                className="rb-drawer-close shrink-0"
                size="sm"
                variant="tertiary"
                onPress={requestCloseEditor}
              >
                <Glyph name="close" size={15} />
              </Button>
              <Drawer.Heading className="text-base font-bold">
                {editingChannel ? t("channel.edit") : t("channel.add")}
              </Drawer.Heading>
            </Drawer.Header>

            <Form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSave}>
              <Drawer.Body className="flex flex-1 flex-col gap-4 overflow-y-auto">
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
                  value={draft.name}
                  onChange={(name) => setDraft((prev) => ({ ...prev, name }))}
                >
                  <Label>{t("channel.name")}</Label>
                  <Input
                    autoFocus
                    placeholder={t("channel.defaultName")}
                    variant="secondary"
                  />
                </TextField>

                  <div className="flex flex-col gap-1.5">
                    <Label>{t("channel.type")}</Label>
                    <Segment
                      className="rb-segment-h9"
                      selectedKey={draft.type}
                      onSelectionChange={(key) => {
                        const nextType = String(key) as ChannelType;
                        setDraft((prev) => ({
                          ...prev,
                          type: nextType,
                          endpoint:
                            !editingChannel &&
                            (prev.endpoint === defaultEndpointFor(prev.type) || !prev.endpoint)
                              ? defaultEndpointFor(nextType)
                              : prev.endpoint,
                          topic: nextType === "bark" ? "" : prev.topic,
                        }));
                      }}
                    >
                      <Segment.Item id="bark">Bark</Segment.Item>
                      <Segment.Item id="ntfy">Ntfy</Segment.Item>
                    </Segment>
                  </div>

                <TextField
                  fullWidth
                  isRequired
                  maxLength={300}
                  value={draft.endpoint}
                  onChange={(endpoint) => setDraft((prev) => ({ ...prev, endpoint }))}
                >
                  <Label>{t("channel.endpoint")}</Label>
                  <Input
                    className="font-mono"
                    placeholder={defaultEndpointFor(draft.type)}
                    type="url"
                    variant="secondary"
                  />
                  {draft.endpoint.toLowerCase().startsWith("http://") && (
                    <Description className="text-warning">{t("channel.httpWarning")}</Description>
                  )}
                </TextField>

                {draft.type === "ntfy" && (
                  <TextField
                    fullWidth
                    isRequired
                    maxLength={64}
                    value={draft.topic}
                    onChange={(topic) => setDraft((prev) => ({ ...prev, topic }))}
                  >
                    <Label>{t("channel.topic")}</Label>
                    <Input className="font-mono" placeholder="rubidium-alerts" variant="secondary" />
                  </TextField>
                )}

                <TextField
                  fullWidth
                  isDisabled={draft.clearCredential}
                  maxLength={512}
                  value={draft.credential}
                  onChange={(credential) => setDraft((prev) => ({ ...prev, credential }))}
                >
                  <Label>
                    {t("channel.credential")}{" "}
                    <span className="text-muted text-xs font-normal">({t("channel.optional")})</span>
                  </Label>
                  <Input
                    autoComplete="off"
                    placeholder={
                      editingChannel?.credentialConfigured
                        ? t("channel.keepCredential")
                        : draft.type === "bark"
                          ? "Bark Device Key"
                          : "Bearer token"
                    }
                    type="password"
                    variant="secondary"
                  />
                  {editingChannel?.credentialConfigured && !draft.clearCredential && (
                    <Description>{t("channel.savedCredential")}</Description>
                  )}
                </TextField>

                {editingChannel?.credentialConfigured && (
                  <div className="flex flex-col gap-2 pt-1">
                    <Switch
                      isSelected={draft.clearCredential}
                      onChange={(clearCredential) =>
                        setDraft((prev) => ({
                          ...prev,
                          clearCredential,
                          credential: clearCredential ? "" : prev.credential,
                        }))
                      }
                    >
                      <Switch.Content className="text-sm">
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                        {t("channel.clearCredential")}
                      </Switch.Content>
                    </Switch>
                    {draft.clearCredential && (
                      <Alert status="warning">
                        <Alert.Indicator />
                        <Alert.Content>
                          <Alert.Description className="text-xs">
                            {t("channel.clearWarning")}
                          </Alert.Description>
                        </Alert.Content>
                      </Alert>
                    )}
                  </div>
                )}
              </Drawer.Body>

              <Drawer.Footer className="flex items-center justify-end gap-2">
                <Button variant="outline" onPress={requestCloseEditor}>
                  {t("common.cancel")}
                </Button>
                <Button isPending={submitting} type="submit" variant="primary">
                  {t("channel.save")}
                </Button>
              </Drawer.Footer>
            </Form>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>

      {/* Delete Channel Confirmation */}
      <AlertDialog.Backdrop
        isOpen={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>
                {t("channel.deleteTitle", { name: deleteTarget?.name ?? "" })}
              </AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">
                {t("channel.deleteDescription")}
              </p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="outline" onPress={() => setDeleteTarget(null)}>
                {t("common.cancel")}
              </Button>
              <Button isPending={deleting} variant="danger" onPress={handleDelete}>
                {t("channel.delete")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>

      {/* Discard Unsaved Changes Confirmation */}
      <AlertDialog.Backdrop isOpen={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning" />
              <AlertDialog.Heading>{t("channel.discardTitle")}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">
                {t("channel.discardDescription")}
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
                  setEditorTarget(null);
                }}
              >
                {t("common.discard")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
  );
}
