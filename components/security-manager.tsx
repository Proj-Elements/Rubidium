"use client";

import {
  Alert,
  AlertDialog,
  Button,
  Card,
  Chip,
  Description,
  FieldError,
  Form,
  Input,
  Label,
  NumberField,
  Skeleton,
  Surface,
  TextField,
  toast,
} from "@heroui/react";
import { EmptyState, ListView, Segment } from "@heroui-pro/react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { passwordValidationIssue } from "@/lib/password-policy";
import { SCHEDULE_TIME_ZONE } from "@/lib/types";
import { api, errorMessage, formatTime } from "@/lib/ui";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";
import { PaginationBar } from "./pagination-bar";

interface SecurityPayload {
  sessions: Array<{ id: string; expiresAt: number }>;
  tokens: Array<{ id: string; name: string; scope: "read" | "write"; expiresAt: number }>;
  sessionPagination: { page: number; pageSize: number; total: number };
}

const API_DOCS_URL = "https://github.com/Proj-Elements/Rubidium/blob/main/docs/api-mcp.md#http-api";
const MCP_DOCS_URL =
  "https://github.com/Proj-Elements/Rubidium/blob/main/docs/api-mcp.md#mcp-streamable-http";

export function SecurityManager({
  displayTimeZone = SCHEDULE_TIME_ZONE,
}: {
  displayTimeZone?: string;
}) {
  const { locale, t, tx } = useTranslations();

  const [sessionPage, setSessionPage] = useState(1);
  const [data, setData] = useState<SecurityPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  // Password form
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  // Token creation
  const [tokenName, setTokenName] = useState("");
  const [tokenScope, setTokenScope] = useState<"read" | "write">("read");
  const [tokenDays, setTokenDays] = useState<number>(90);
  const [creatingToken, setCreatingToken] = useState(false);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);

  // MCP address disclosure
  const [showMcp, setShowMcp] = useState(false);
  const mcpAddress =
    typeof window !== "undefined" ? `${window.location.origin}/api/mcp` : "/api/mcp";

  // Revocation dialog
  const [revokeTarget, setRevokeTarget] = useState<{
    id: string;
    name: string;
    kind: "session" | "token";
  } | null>(null);
  const [revoking, setRevoking] = useState(false);

  const loadSecurity = useCallback(
    async (page: number) => {
      setLoading(true);
      setLoadError("");
      try {
        const res = await api<SecurityPayload>(`/api/security?page=${page}`);
        setData(res);
      } catch (err) {
        setLoadError(errorMessage(err, locale));
      } finally {
        setLoading(false);
      }
    },
    [locale],
  );

  useEffect(() => {
    let cancelled = false;
    api<SecurityPayload>(`/api/security?page=${sessionPage}`)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setLoadError("");
        }
      })
      .catch((err) => {
        if (!cancelled) setLoadError(errorMessage(err, locale));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [locale, sessionPage]);

  const newPasswordIssue =
    newPassword.length > 0 ? passwordValidationIssue(newPassword) : null;
  const passwordMismatch =
    confirmPassword.length > 0 && confirmPassword !== newPassword;

  async function copyText(value: string, successMessage: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(successMessage);
    } catch {
      toast.danger(t("security.clipboardDenied"));
    }
  }

  async function handlePasswordSubmit(event: FormEvent) {
    event.preventDefault();
    setPasswordError("");
    const issue = passwordValidationIssue(newPassword);
    if (issue) {
      setPasswordError(t(issue.key, issue.values));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(t("security.passwordMismatch"));
      return;
    }

    setSavingPassword(true);
    try {
      await api<{ saved: boolean }>("/api/security", {
        method: "POST",
        body: JSON.stringify({
          action: "password",
          current: currentPassword,
          next: newPassword,
        }),
      });
      toast.success(t("security.passwordChanged"));
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      await loadSecurity(1);
    } catch (err) {
      setPasswordError(errorMessage(err, locale));
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleCreateToken(event: FormEvent) {
    event.preventDefault();
    if (!tokenName.trim()) return;
    setCreatingToken(true);
    try {
      const res = await api<{ token: string }>("/api/security", {
        method: "POST",
        body: JSON.stringify({
          action: "token",
          name: tokenName.trim(),
          scope: tokenScope,
          days: Number.isFinite(tokenDays) ? Math.max(0, Math.min(365, Math.trunc(tokenDays))) : 0,
        }),
      });
      setRevealedToken(res.token);
      setTokenName("");
      await loadSecurity(sessionPage);
    } catch (err) {
      toast.danger(errorMessage(err, locale));
    } finally {
      setCreatingToken(false);
    }
  }

  async function handleRevoke() {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await api<{ revoked: boolean }>("/api/security", {
        method: "POST",
        body: JSON.stringify({
          action: "revoke",
          id: revokeTarget.id,
          kind: revokeTarget.kind,
        }),
      });
      toast.success(
        revokeTarget.kind === "session"
          ? t("security.sessionRevoked")
          : t("security.credentialRevoked"),
      );
      setRevokeTarget(null);
      await loadSecurity(sessionPage);
    } catch (err) {
      toast.danger(errorMessage(err, locale));
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {loadError && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{loadError}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Change Password */}
        <Card className="flex flex-col gap-4 rounded-2xl p-6">
          <Card.Header className="flex flex-col items-start gap-1 p-0">
            <Card.Title className="text-base font-semibold">{t("security.password")}</Card.Title>
            <Card.Description className="text-muted text-xs">
              {tx("settings.passwordDescription")}
            </Card.Description>
          </Card.Header>

          <Form className="flex flex-col gap-3.5" onSubmit={handlePasswordSubmit}>
            {passwordError && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{passwordError}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}

            <TextField
              fullWidth
              isRequired
              value={currentPassword}
              onChange={setCurrentPassword}
            >
              <Label>{t("security.currentPassword")}</Label>
              <Input autoComplete="current-password" type="password" variant="secondary" />
            </TextField>

            <TextField
              fullWidth
              isInvalid={Boolean(newPasswordIssue)}
              isRequired
              value={newPassword}
              onChange={setNewPassword}
            >
              <Label>{t("security.newPassword")}</Label>
              <Input autoComplete="new-password" type="password" variant="secondary" />
              {newPasswordIssue && (
                <FieldError>{t(newPasswordIssue.key, newPasswordIssue.values)}</FieldError>
              )}
            </TextField>

            <TextField
              fullWidth
              isInvalid={passwordMismatch}
              isRequired
              value={confirmPassword}
              onChange={setConfirmPassword}
            >
              <Label>{t("security.confirmPassword")}</Label>
              <Input
                autoComplete="new-password"
                placeholder={t("security.confirmHint")}
                type="password"
                variant="secondary"
              />
              {passwordMismatch && <FieldError>{t("security.passwordMismatch")}</FieldError>}
            </TextField>

            <div className="pt-1">
              <Button
                isDisabled={Boolean(newPasswordIssue) || passwordMismatch}
                isPending={savingPassword}
                size="sm"
                type="submit"
                variant="primary"
              >
                {t("security.changePassword")}
              </Button>
            </div>
          </Form>
        </Card>

        {/* API & MCP Integration */}
        <Card className="flex flex-col justify-between gap-4 rounded-2xl p-6">
          <div className="flex flex-col gap-4">
            <Card.Header className="flex flex-col items-start gap-1 p-0">
              <Card.Title className="text-base font-semibold">
                {tx("settings.integrationsTitle")}
              </Card.Title>
              <Card.Description className="text-muted text-xs">
                {tx("settings.integrationsDescription")}
              </Card.Description>
            </Card.Header>

            <div className="flex flex-wrap items-center gap-4">
              <a
                className="text-link hover:text-foreground inline-flex items-center gap-1.5 text-sm font-medium no-underline"
                href={API_DOCS_URL}
                rel="noopener noreferrer"
                target="_blank"
              >
                <Glyph name="external" size={14} />
                <span>{t("security.apiDocs")}</span>
              </a>
              <a
                className="text-link hover:text-foreground inline-flex items-center gap-1.5 text-sm font-medium no-underline"
                href={MCP_DOCS_URL}
                rel="noopener noreferrer"
                target="_blank"
              >
                <Glyph name="external" size={14} />
                <span>{t("security.mcpDocs")}</span>
              </a>
            </div>

            {showMcp && (
              <Surface className="flex flex-col gap-2 rounded-xl p-3.5" variant="secondary">
                <Label htmlFor="mcp-address-input">{t("security.mcpAddressLabel")}</Label>
                <div className="flex items-center gap-2">
                  <Input
                    aria-label={t("security.mcpAddressLabel")}
                    className="min-w-0 flex-1 font-mono text-xs"
                    id="mcp-address-input"
                    readOnly
                    value={mcpAddress}
                    variant="primary"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onPress={() => void copyText(mcpAddress, t("security.mcpCopied"))}
                  >
                    <Glyph name="copy" size={14} />
                    {t("security.copyMcpAddress")}
                  </Button>
                </div>
              </Surface>
            )}
          </div>

          <div>
            <Button
              aria-expanded={showMcp}
              size="sm"
              variant="outline"
              onPress={() => setShowMcp((prev) => !prev)}
            >
              <Glyph name="terminal" size={14} />
              {t("security.openMcpAddress")}
            </Button>
          </div>
        </Card>
      </div>

      {/* API Credentials */}
      <Card className="flex flex-col gap-5 rounded-2xl p-6">
        <Card.Header className="flex flex-col items-start gap-1 p-0">
          <Card.Title className="text-base font-semibold">
            {t("security.apiCredentials")}
          </Card.Title>
          <Card.Description className="text-muted text-xs">
            {tx("settings.tokensDescription")}
          </Card.Description>
        </Card.Header>

        {revealedToken && (
          <Alert status="success">
            <Alert.Indicator />
            <Alert.Content className="flex flex-col gap-2">
              <Alert.Title>{t("security.newCredentialLabel")}</Alert.Title>
              <Alert.Description>{t("security.tokenShownOnce")}</Alert.Description>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <code className="bg-surface text-foreground rounded-lg px-2.5 py-1.5 font-mono text-xs select-all">
                  {revealedToken}
                </code>
                <Button
                  size="sm"
                  variant="primary"
                  onPress={() => void copyText(revealedToken, t("security.credentialCopied"))}
                >
                  <Glyph name="copy" size={13} />
                  {t("security.copyCredential")}
                </Button>
                <Button
                  aria-label={t("security.dismissCredential")}
                  size="sm"
                  variant="ghost"
                  onPress={() => setRevealedToken(null)}
                >
                  {t("common.close")}
                </Button>
              </div>
            </Alert.Content>
          </Alert>
        )}

        <Form
          className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1.2fr_auto_11rem_auto]"
          onSubmit={handleCreateToken}
        >
          <TextField fullWidth isRequired maxLength={80} value={tokenName} onChange={setTokenName}>
            <Label>{t("security.credentialName")}</Label>
            <Input placeholder="MCP Client" variant="secondary" />
          </TextField>

          <div className="flex flex-col gap-1.5">
            <Label>{t("security.permission")}</Label>
            <Segment
              selectedKey={tokenScope}
              size="sm"
              onSelectionChange={(key) => setTokenScope(String(key) as "read" | "write")}
            >
              <Segment.Item id="read">{t("security.readOnly")}</Segment.Item>
              <Segment.Item id="write">{t("security.readWrite")}</Segment.Item>
            </Segment>
          </div>

          <NumberField
            fullWidth
            maxValue={365}
            minValue={0}
            value={tokenDays}
            variant="secondary"
            onChange={(val) => setTokenDays(Number.isFinite(val) ? val : 0)}
          >
            <Label>{t("security.validDays")}</Label>
            <NumberField.Group>
              <NumberField.DecrementButton />
              <NumberField.Input />
              <NumberField.IncrementButton />
            </NumberField.Group>
          </NumberField>

          <Button isPending={creatingToken} size="md" type="submit" variant="primary">
            <Glyph name="key" size={14} />
            {t("security.create")}
          </Button>
        </Form>

        <Description className="text-muted -mt-2 text-xs">{t("security.expiryHelp")}</Description>

        {loading && !data ? (
          <Skeleton className="h-24 w-full rounded-xl" />
        ) : !data || data.tokens.length === 0 ? (
          <EmptyState size="sm">
            <EmptyState.Header>
              <EmptyState.Media variant="icon">
                <Glyph name="key" size={18} />
              </EmptyState.Media>
              <EmptyState.Title>{t("security.noCredentials")}</EmptyState.Title>
            </EmptyState.Header>
          </EmptyState>
        ) : (
          <ListView
            aria-label={t("security.apiCredentials")}
            items={data.tokens}
            selectionMode="none"
            variant="secondary"
          >
            {(token) => (
              <ListView.Item id={token.id} textValue={token.name}>
                <ListView.ItemContent>
                  <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-col">
                      <div className="flex items-center gap-2">
                        <ListView.Title>{token.name}</ListView.Title>
                        <Chip
                          color={token.scope === "write" ? "accent" : "default"}
                          size="sm"
                          variant="soft"
                        >
                          {token.scope === "write"
                            ? t("security.readWrite")
                            : t("security.readOnly")}
                        </Chip>
                      </div>
                      <ListView.Description>
                        {token.expiresAt === 0
                          ? t("security.neverExpires")
                          : t("security.expiresAt", {
                              time: formatTime(
                                new Date(token.expiresAt).toISOString(),
                                { timeZone: displayTimeZone },
                                locale,
                              ),
                            })}
                      </ListView.Description>
                    </div>
                  </div>
                </ListView.ItemContent>
                <ListView.ItemAction>
                  <Button
                    size="sm"
                    variant="danger-soft"
                    onPress={() =>
                      setRevokeTarget({ id: token.id, name: token.name, kind: "token" })
                    }
                  >
                    {t("security.revokeCredential")}
                  </Button>
                </ListView.ItemAction>
              </ListView.Item>
            )}
          </ListView>
        )}
      </Card>

      {/* Active Browser Sessions */}
      <Card className="flex flex-col gap-4 rounded-2xl p-6">
        <Card.Header className="flex flex-row items-center justify-between gap-3 p-0">
          <div>
            <Card.Title className="text-base font-semibold">{t("security.sessions")}</Card.Title>
            <Card.Description className="text-muted text-xs">
              {tx("settings.sessionsDescription")}
            </Card.Description>
          </div>
          {data && (
            <Chip size="sm" variant="soft">
              <Chip.Label className="tabular-nums">{data.sessionPagination.total}</Chip.Label>
            </Chip>
          )}
        </Card.Header>

        {loading && !data ? (
          <Skeleton className="h-24 w-full rounded-xl" />
        ) : !data || data.sessions.length === 0 ? (
          <EmptyState size="sm">
            <EmptyState.Header>
              <EmptyState.Media variant="icon">
                <Glyph name="shieldKeyhole" size={18} />
              </EmptyState.Media>
              <EmptyState.Title>{t("security.noSessions")}</EmptyState.Title>
            </EmptyState.Header>
          </EmptyState>
        ) : (
          <>
            <ListView
              aria-label={t("security.sessionList")}
              items={data.sessions}
              selectionMode="none"
              variant="secondary"
            >
              {(session) => {
                const label = t("security.sessionId", { id: session.id.slice(0, 8) });
                return (
                  <ListView.Item id={session.id} textValue={label}>
                    <ListView.ItemContent>
                      <div className="flex min-w-0 flex-col">
                        <ListView.Title>{label}</ListView.Title>
                        <ListView.Description>
                          {t("security.expiresAt", {
                            time: formatTime(
                              new Date(session.expiresAt).toISOString(),
                              { timeZone: displayTimeZone },
                              locale,
                            ),
                          })}
                        </ListView.Description>
                      </div>
                    </ListView.ItemContent>
                    <ListView.ItemAction>
                      <Button
                        size="sm"
                        variant="danger-soft"
                        onPress={() =>
                          setRevokeTarget({ id: session.id, name: label, kind: "session" })
                        }
                      >
                        {t("security.revokeSession")}
                      </Button>
                    </ListView.ItemAction>
                  </ListView.Item>
                );
              }}
            </ListView>

            <PaginationBar
              page={data.sessionPagination.page}
              pageSize={data.sessionPagination.pageSize}
              total={data.sessionPagination.total}
              onPageChange={setSessionPage}
            />
          </>
        )}
      </Card>

      {/* Revoke Confirmation */}
      <AlertDialog.Backdrop
        isOpen={revokeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
      >
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>
                {t("security.revokeTitle", { name: revokeTarget?.name ?? "" })}
              </AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">
                {revokeTarget?.kind === "token"
                  ? t("security.revokeTokenDescription")
                  : t("security.revokeSessionDescription")}
              </p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="outline" onPress={() => setRevokeTarget(null)}>
                {t("common.cancel")}
              </Button>
              <Button isPending={revoking} variant="danger" onPress={handleRevoke}>
                {t("security.confirmRevoke")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
  );
}
