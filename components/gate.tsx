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
    <main className="bg-background grid min-h-dvh place-items-center px-4 py-8">
      <div className="flex w-full max-w-[26rem] flex-col gap-4">
        <header className="flex items-center justify-between gap-3 px-1">
          <Brand />
          <div className="flex items-center gap-1">
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </header>

        <Card className="w-full p-6 sm:p-7">
          <Card.Header className="flex flex-col items-start gap-1.5 p-0">
            <h1 className="text-foreground text-xl font-bold tracking-tight">
              {isSetup ? t("gate.createPassword") : t("gate.signIn")}
            </h1>
            <Card.Description className="text-muted text-sm leading-relaxed">
              {isSetup ? tx("gate.setupSubtitle") : tx("gate.loginSubtitle")}
            </Card.Description>
          </Card.Header>

          <Card.Content className="mt-5 flex flex-col gap-4 p-0">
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
                  className="mt-1"
                  fullWidth
                  isDisabled={isSetup && (Boolean(passwordIssue) || mismatch)}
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

        <footer className="text-muted flex items-center justify-center gap-1.5 pt-1 text-xs">
          <Glyph name="shield" size={13} />
          <span>{t("app.description")}</span>
        </footer>
      </div>
    </main>
  );
}
