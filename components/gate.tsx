"use client";

import {
  Alert,
  Button,
  Card,
  Description,
  FieldError,
  Form,
  Input,
  Label,
  TextField,
} from "@heroui/react";
import { useState, type FormEvent } from "react";
import { passwordValidationIssue } from "@/lib/password-policy";
import { SCHEDULE_TIME_ZONE } from "@/lib/types";
import { api, errorMessage } from "@/lib/ui";
import { Brand } from "./brand";
import { Glyph } from "./icons";
import { LanguageSwitcher } from "./language-switcher";
import { useTranslations } from "./locale-provider";
import { ThemeToggle } from "./theme-provider";
import { TimeZonePicker } from "./time-zone-picker";

export interface SessionState {
  authenticated: boolean;
  initialized: boolean;
  setupEnabled: boolean;
  setupTokenRequired: boolean;
}

export function Gate({
  session,
  onAuthenticated,
}: {
  session: SessionState;
  onAuthenticated: () => Promise<void> | void;
}) {
  const { locale, t, tx } = useTranslations();
  const isSetup = !session.initialized;

  const [setupToken, setSetupToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [timeZone, setTimeZone] = useState(() => {
    try {
      const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return detected && !/^[+-]/.test(detected) ? detected : SCHEDULE_TIME_ZONE;
    } catch {
      return SCHEDULE_TIME_ZONE;
    }
  });
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const passwordIssue = isSetup && password.length > 0 ? passwordValidationIssue(password) : null;
  const mismatch = isSetup && confirmPassword.length > 0 && confirmPassword !== password;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");

    if (!password) {
      setError(t("gate.passwordRequired"));
      return;
    }

    if (isSetup) {
      if (session.setupTokenRequired && !setupToken.trim()) {
        setError(t("gate.invalidSetupToken"));
        return;
      }
      const issue = passwordValidationIssue(password);
      if (issue) {
        setError(t(issue.key, issue.values));
        return;
      }
      if (password !== confirmPassword) {
        setError(t("gate.passwordMismatch"));
        return;
      }
    }

    setSubmitting(true);
    try {
      await api<{ authenticated: boolean }>("/api/session", {
        method: "POST",
        body: JSON.stringify(
          isSetup
            ? {
                mode: "setup",
                password,
                timeZone,
                ...(session.setupTokenRequired ? { setupToken: setupToken.trim() } : {}),
              }
            : {
                mode: "login",
                password,
              },
        ),
      });
      await onAuthenticated();
    } catch (err) {
      setError(errorMessage(err, locale));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="bg-background relative flex min-h-dvh flex-col justify-between p-4 sm:p-8">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3">
        <Brand />
        <div className="flex items-center gap-1">
          <LanguageSwitcher />
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto my-auto flex w-full max-w-md flex-col py-6">
        <Card className="w-full rounded-2xl p-6 sm:p-8">
          <Card.Header className="flex flex-col items-start gap-1.5 p-0">
            <span className="text-accent text-xs font-semibold tracking-wide">
              {tx("gate.eyebrow")}
            </span>
            <Card.Title className="text-foreground text-xl font-bold tracking-tight">
              <h1 className="text-xl font-bold tracking-tight">
                {isSetup ? t("gate.createPassword") : t("gate.signIn")}
              </h1>
            </Card.Title>
            <Card.Description className="text-muted text-sm leading-relaxed">
              {isSetup ? tx("gate.setupSubtitle") : tx("gate.loginSubtitle")}
            </Card.Description>
          </Card.Header>

          <Card.Content className="mt-6 flex flex-col gap-4 p-0">
            {isSetup && !session.setupEnabled ? (
              <Alert status="warning">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>{t("gate.createPassword")}</Alert.Title>
                  <Alert.Description>{t("gate.setupDisabled")}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : (
              <Form className="flex flex-col gap-4" onSubmit={handleSubmit}>
                {error && (
                  <Alert status="danger">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description>{error}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}

                {isSetup && session.setupTokenRequired && (
                  <TextField
                    fullWidth
                    isRequired
                    name="setupToken"
                    value={setupToken}
                    onChange={setSetupToken}
                  >
                    <Label>{t("gate.setupToken")}</Label>
                    <Input
                      autoComplete="one-time-code"
                      placeholder="RUBIDIUM_SETUP_TOKEN"
                      type="password"
                      variant="secondary"
                    />
                    <Description>{tx("gate.setupTokenHint")}</Description>
                  </TextField>
                )}

                <TextField
                  fullWidth
                  isRequired
                  isInvalid={Boolean(passwordIssue)}
                  name="password"
                  value={password}
                  onChange={setPassword}
                >
                  <Label>{isSetup ? t("gate.setPassword") : t("gate.password")}</Label>
                  <Input
                    autoComplete={isSetup ? "new-password" : "current-password"}
                    autoFocus={!isSetup || !session.setupTokenRequired}
                    placeholder="••••••••"
                    type="password"
                    variant="secondary"
                  />
                  {passwordIssue && (
                    <FieldError>{t(passwordIssue.key, passwordIssue.values)}</FieldError>
                  )}
                </TextField>

                {isSetup && (
                  <>
                    <TextField
                      fullWidth
                      isRequired
                      isInvalid={mismatch}
                      name="confirmPassword"
                      value={confirmPassword}
                      onChange={setConfirmPassword}
                    >
                      <Label>{t("gate.confirmPassword")}</Label>
                      <Input
                        autoComplete="new-password"
                        placeholder={t("gate.confirmPasswordHint")}
                        type="password"
                        variant="secondary"
                      />
                      {mismatch && <FieldError>{t("gate.passwordMismatch")}</FieldError>}
                    </TextField>

                    <TimeZonePicker
                      id="gate-timezone"
                      label={t("settings.timeZone")}
                      value={timeZone}
                      variant="secondary"
                      onChange={setTimeZone}
                    />
                  </>
                )}

                <Button
                  className="mt-2"
                  fullWidth
                  isPending={submitting}
                  type="submit"
                  variant="primary"
                >
                  <Glyph name="lock" size={15} />
                  {isSetup ? t("gate.finishSetup") : t("gate.enterWorkspace")}
                </Button>
              </Form>
            )}
          </Card.Content>
        </Card>
      </main>

      <footer className="text-muted mx-auto flex w-full max-w-5xl items-center justify-center gap-2 text-xs">
        <Glyph name="shield" size={14} className="text-muted" />
        <span>{t("app.description")}</span>
      </footer>
    </div>
  );
}
