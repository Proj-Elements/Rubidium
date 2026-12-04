"use client";

import {
  Accordion,
  Alert,
  AlertDialog,
  Button,
  Card,
  Form,
  Input,
  Label,
  NumberField,
  Skeleton,
  Surface,
  Tabs,
  TextField,
  toast,
} from "@heroui/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ChannelManager } from "@/components/channel-manager";
import { DataTransfer } from "@/components/data-transfer";
import { Glyph } from "@/components/icons";
import { useTranslations } from "@/components/locale-provider";
import { SecurityManager } from "@/components/security-manager";
import { TimeZonePicker } from "@/components/time-zone-picker";
import { useNavigationGuard, useUnsavedGuard } from "@/components/use-unsaved";
import { useWorkspace } from "@/components/workspace-context";
import { settingsFields } from "@/lib/contracts";
import { DEFAULT_SETTINGS, SCHEDULE_TIME_ZONE, type AppSettings } from "@/lib/types";
import { api, errorMessage } from "@/lib/ui";

type SettingsTab = "channels" | "preferences" | "security" | "transfer";

function SettingsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale, t, tx } = useTranslations();
  const { guardNavigation } = useNavigationGuard();
  const { notifyChange } = useWorkspace();
  const localeRef = useRef(locale);

  const rawTab = searchParams.get("tab") as SettingsTab | null;
  const activeTab: SettingsTab =
    rawTab && ["channels", "preferences", "security", "transfer"].includes(rawTab)
      ? rawTab
      : "channels";

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const settingsRef = useRef(DEFAULT_SETTINGS);
  const [baselineSettings, setBaselineSettings] = useState<AppSettings | null>(null);
  const baselineSettingsRef = useRef<AppSettings | null>(null);
  const revisionRef = useRef(1);
  const savingRef = useRef(false);
  const [dataDir, setDataDir] = useState("");
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [savingRetention, setSavingRetention] = useState(false);
  const [confirmCleanOpen, setConfirmCleanOpen] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  function updateSettings(update: (current: AppSettings) => AppSettings) {
    const next = update(settingsRef.current);
    settingsRef.current = next;
    setSettings(next);
  }

  const reloadSettings = useCallback(async () => {
    setLoadingSettings(true);
    setLoadError("");
    setConflict(false);
    try {
      const res = await api<{ settings: AppSettings; revision: number; dataDir: string }>(
        "/api/settings",
      );
      settingsRef.current = res.settings;
      setSettings(res.settings);
      baselineSettingsRef.current = res.settings;
      setBaselineSettings(res.settings);
      revisionRef.current = res.revision;
      setDataDir(res.dataDir);
    } catch (err) {
      setLoadError(errorMessage(err, localeRef.current));
    } finally {
      setLoadingSettings(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api<{ settings: AppSettings; revision: number; dataDir: string }>("/api/settings")
      .then((res) => {
        if (cancelled) return;
        settingsRef.current = res.settings;
        setSettings(res.settings);
        baselineSettingsRef.current = res.settings;
        setBaselineSettings(res.settings);
        revisionRef.current = res.revision;
        setDataDir(res.dataDir);
        setLoadError("");
      })
      .catch((err) => {
        if (!cancelled) setLoadError(errorMessage(err, localeRef.current));
      })
      .finally(() => {
        if (!cancelled) setLoadingSettings(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isDirty = baselineSettings !== null && JSON.stringify(settings) !== JSON.stringify(baselineSettings);
  useUnsavedGuard("settings-preferences", isDirty);

  async function saveSettings(kind: "preferences" | "retention") {
    if (savingRef.current) return;
    const baseline = baselineSettingsRef.current;
    if (!baseline) return;

    const setBusy = kind === "preferences" ? setSavingPreferences : setSavingRetention;
    const committedFields: Partial<AppSettings> = kind === "preferences"
      ? {
          title: settings.title,
          sound: settings.sound,
          group: settings.group,
          icon: settings.icon,
          displayTimeZone: settings.displayTimeZone,
        }
      : { historyRetentionDays: settings.historyRetentionDays };
    const submittedSettings = { ...baseline, ...committedFields };
    const parsedSettings = settingsFields.safeParse(submittedSettings);
    const requestSettings = parsedSettings.success ? parsedSettings.data : submittedSettings;

    savingRef.current = true;
    setBusy(true);
    setConflict(false);
    try {
      const res = await api<{ saved: boolean; revision: number }>("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ ...requestSettings, revision: revisionRef.current }),
      });
      const nextBaseline = { ...baselineSettingsRef.current! };
      for (const key of Object.keys(committedFields) as Array<keyof AppSettings>) {
        Object.assign(nextBaseline, { [key]: requestSettings[key] });
      }
      baselineSettingsRef.current = nextBaseline;
      setBaselineSettings(nextBaseline);
      revisionRef.current = res.revision;
      updateSettings((current) => {
        const next = { ...current };
        for (const key of Object.keys(committedFields) as Array<keyof AppSettings>) {
          if (Object.is(current[key], settings[key])) {
            Object.assign(next, { [key]: requestSettings[key] });
          }
        }
        return next;
      });
      toast.success(
        kind === "preferences" ? t("settings.preferencesSaved") : t("settings.retentionSaved"),
      );
      notifyChange();
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 409) {
        setConflict(true);
      }
      toast.danger(errorMessage(err, locale));
    } finally {
      savingRef.current = false;
      setBusy(false);
    }
  }

  async function handleCleanOld() {
    setCleaning(true);
    try {
      const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
      const res = await api<{ removed: number }>("/api/deliveries", {
        method: "DELETE",
        body: JSON.stringify({ before: cutoff, all: true, compact: true }),
      });
      toast.success(t("settings.cleaned", { count: res.removed }));
      setConfirmCleanOpen(false);
      notifyChange();
    } catch (err) {
      toast.danger(errorMessage(err, locale));
    } finally {
      setCleaning(false);
    }
  }

  const displayTimeZone = settings.displayTimeZone || SCHEDULE_TIME_ZONE;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-foreground text-2xl font-bold tracking-tight">{t("page.settings")}</h1>
        <p className="text-muted text-sm">{tx("settings.subtitle")}</p>
      </header>

      <Tabs
        className="rb-settings-tabs"
        selectedKey={activeTab}
        variant="secondary"
        onSelectionChange={(key) => {
          const next = String(key) as SettingsTab;
          if (next === activeTab) return;
          guardNavigation(() => {
            router.replace(next === "channels" ? "/settings" : `/settings?tab=${next}`, {
              scroll: false,
            });
          });
        }}
      >
        <Tabs.ListContainer>
          <Tabs.List aria-label={t("settings.category")}>
            <Tabs.Tab id="channels">
              {tx("settings.tabChannels")}
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="preferences">
              {tx("settings.tabPreferences")}
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="security">
              {tx("settings.tabSecurity")}
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="transfer">
              {tx("settings.tabTransfer")}
              <Tabs.Indicator />
            </Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>

        <Tabs.Panel className="px-0 pt-5" id="channels">
          <ChannelManager />
        </Tabs.Panel>

        <Tabs.Panel className="px-0 pt-5" id="preferences">
          {loadError ? (
            <Alert status="danger">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Description>{loadError}</Alert.Description>
                <Button className="mt-2" size="sm" variant="outline" onPress={reloadSettings}>
                  {t("common.retry")}
                </Button>
              </Alert.Content>
            </Alert>
          ) : loadingSettings ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Skeleton className="h-72 rounded-2xl" />
              <Skeleton className="h-72 rounded-2xl" />
            </div>
          ) : (
            <div className="flex flex-col gap-6">
              {conflict && (
                <Alert status="warning">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Title>{t("settings.conflict")}</Alert.Title>
                    <Button className="mt-2" size="sm" variant="outline" onPress={reloadSettings}>
                      {t("common.reloadLatest")}
                    </Button>
                  </Alert.Content>
                </Alert>
              )}

              <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
                {/* Notification Preferences */}
                <Card className="gap-5 p-6">
                  <Card.Header className="flex flex-col items-start gap-1 p-0">
                    <Card.Title className="text-base font-semibold">
                      {t("settings.preferences")}
                    </Card.Title>
                    <Card.Description className="text-muted text-xs">
                      {tx("settings.preferencesDescription")}
                    </Card.Description>
                  </Card.Header>

                  <Form
                    className="flex flex-col gap-4"
                    onSubmit={(event: FormEvent) => {
                      event.preventDefault();
                      void saveSettings("preferences");
                    }}
                  >
                    <TimeZonePicker
                      id="settings-timezone"
                      label={t("settings.timeZone")}
                      value={displayTimeZone}
                      variant="secondary"
                      onChange={(zone) =>
                        updateSettings((prev) => ({ ...prev, displayTimeZone: zone }))
                      }
                    />

                    <TextField
                      fullWidth
                      isRequired
                      maxLength={100}
                      value={settings.title}
                      onChange={(title) => updateSettings((prev) => ({ ...prev, title }))}
                    >
                      <Label>{t("settings.defaultTitle")}</Label>
                      <Input variant="secondary" />
                    </TextField>

                    <Accordion className="rb-accordion-flush" variant="default">
                      <Accordion.Item id="more-options">
                        <Accordion.Heading>
                          <Accordion.Trigger>
                            <span className="text-sm font-medium">
                              {t("settings.moreOptions")}
                            </span>
                            <Accordion.Indicator />
                          </Accordion.Trigger>
                        </Accordion.Heading>
                        <Accordion.Panel>
                          <Accordion.Body className="flex flex-col gap-3 pt-2">
                            <TextField
                              fullWidth
                              maxLength={100}
                              value={settings.group}
                              onChange={(group) => updateSettings((prev) => ({ ...prev, group }))}
                            >
                              <Label>{t("settings.defaultGroup")}</Label>
                              <Input placeholder="Rubidium" variant="secondary" />
                            </TextField>

                            <TextField
                              fullWidth
                              maxLength={80}
                              value={settings.sound}
                              onChange={(sound) => updateSettings((prev) => ({ ...prev, sound }))}
                            >
                              <Label>{t("settings.defaultSound")}</Label>
                              <Input placeholder="1107" variant="secondary" />
                            </TextField>

                            <TextField
                              fullWidth
                              maxLength={300}
                              value={settings.icon}
                              onChange={(icon) => updateSettings((prev) => ({ ...prev, icon }))}
                            >
                              <Label>{t("settings.defaultIcon")}</Label>
                              <Input
                                placeholder="https://example.com/icon.png"
                                type="url"
                                variant="secondary"
                              />
                            </TextField>
                          </Accordion.Body>
                        </Accordion.Panel>
                      </Accordion.Item>
                    </Accordion>

                    <div>
                      <Button
                        isDisabled={savingPreferences || savingRetention}
                        isPending={savingPreferences}
                        size="md"
                        type="submit"
                        variant="primary"
                      >
                        {t("settings.savePreferences")}
                      </Button>
                    </div>
                  </Form>
                </Card>

                {/* History Maintenance */}
                <Card className="gap-5 p-6">
                  <Card.Header className="flex flex-col items-start gap-1 p-0">
                    <Card.Title className="text-base font-semibold">
                      {tx("settings.maintenanceTitle")}
                    </Card.Title>
                    <Card.Description className="text-muted text-xs">
                      {tx("settings.maintenanceDescription")}
                    </Card.Description>
                  </Card.Header>

                  <Form
                    className="flex flex-col gap-4"
                    onSubmit={(event: FormEvent) => {
                      event.preventDefault();
                      void saveSettings("retention");
                    }}
                  >
                    <div className="flex flex-wrap items-end gap-3">
                      <NumberField
                        className="w-40"
                        maxValue={36500}
                        minValue={0}
                        value={settings.historyRetentionDays}
                        variant="secondary"
                        onChange={(val) =>
                          updateSettings((prev) => ({
                            ...prev,
                            historyRetentionDays: Number.isFinite(val) ? Math.max(0, val) : 0,
                          }))
                        }
                      >
                        <Label>{t("settings.retentionDays")}</Label>
                        <NumberField.Group>
                          <NumberField.DecrementButton />
                          <NumberField.Input />
                          <NumberField.IncrementButton />
                        </NumberField.Group>
                      </NumberField>

                      <Button
                        isDisabled={savingPreferences || savingRetention}
                        isPending={savingRetention}
                        size="md"
                        type="submit"
                        variant="primary"
                      >
                        {t("settings.saveRetention")}
                      </Button>
                    </div>

                    <div>
                      <Button
                        size="sm"
                        variant="danger-soft"
                        onPress={() => setConfirmCleanOpen(true)}
                      >
                        <Glyph name="trash" size={14} />
                        {t("settings.cleanOld")}
                      </Button>
                    </div>
                  </Form>

                  {dataDir && (
                    <Surface className="flex items-center gap-3 rounded-xl p-3.5" variant="secondary">
                      <Glyph name="database" size={16} className="text-muted shrink-0" />
                      <div className="min-w-0">
                        <div className="text-muted text-xs">{tx("settings.dataDirLabel")}</div>
                        <code className="text-foreground block truncate font-mono text-xs">
                          {dataDir}
                        </code>
                      </div>
                    </Surface>
                  )}
                </Card>
              </div>
            </div>
          )}
        </Tabs.Panel>

        <Tabs.Panel className="px-0 pt-5" id="security">
          <SecurityManager displayTimeZone={displayTimeZone} />
        </Tabs.Panel>

        <Tabs.Panel className="px-0 pt-5" id="transfer">
          <DataTransfer displayTimeZone={displayTimeZone} />
        </Tabs.Panel>
      </Tabs>

      <AlertDialog.Backdrop isOpen={confirmCleanOpen} onOpenChange={setConfirmCleanOpen}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{t("settings.cleanTitle")}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">{t("settings.cleanDescription")}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="outline" onPress={() => setConfirmCleanOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button isPending={cleaning} variant="danger" onPress={handleCleanOld}>
                {t("settings.cleanConfirm")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsPageInner />
    </Suspense>
  );
}
