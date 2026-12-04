"use client";

import { Chip, Kbd } from "@heroui/react";
import { Command, EmptyState } from "@heroui-pro/react";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";
import { useTheme } from "./theme-provider";
import { useNavigationGuard } from "./use-unsaved";

export function CommandPalette({
  isOpen,
  onOpenChange,
  onNewReminder,
  onRefresh,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onNewReminder: () => void;
  onRefresh: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { locale, setLocale, t, tx } = useTranslations();
  const { theme, setTheme } = useTheme();
  const { guardNavigation } = useNavigationGuard();
  const [inputValue, setInputValue] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!isOpen);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onOpenChange]);

  function runAction(key: string | number) {
    const action = String(key);
    onOpenChange(false);
    setInputValue("");

    if (action === "nav:overview") {
      guardNavigation(() => router.push("/"));
    } else if (action === "nav:reminders") {
      guardNavigation(() => router.push("/tasks"));
    } else if (action === "nav:deliveries") {
      guardNavigation(() => router.push("/deliveries"));
    } else if (action === "nav:settings") {
      guardNavigation(() => router.push("/settings"));
    } else if (action === "act:new") {
      onNewReminder();
    } else if (action === "act:refresh") {
      onRefresh();
    } else if (action === "theme:system" || action === "theme:light" || action === "theme:dark") {
      setTheme(action.replace("theme:", "") as "system" | "light" | "dark");
    } else if (action === "lang:zh-CN" || action === "lang:zh-TW" || action === "lang:en") {
      setLocale(action.replace("lang:", "") as "zh-CN" | "zh-TW" | "en");
    }
  }

  return (
    <Command>
      <Command.Backdrop
        isOpen={isOpen}
        onOpenChange={(open) => {
          onOpenChange(open);
          if (!open) setInputValue("");
        }}
      >
        <Command.Container size="lg">
          <Command.Dialog inputValue={inputValue} onInputChange={setInputValue}>
            <Command.InputGroup>
              <Command.InputGroup.Prefix>
                <Glyph name="search" size={16} />
              </Command.InputGroup.Prefix>
              <Command.InputGroup.Input placeholder={tx("shell.commandPlaceholder")} />
              <Command.InputGroup.ClearButton />
              <Command.InputGroup.Suffix>
                <Kbd className="text-xs">
                  <Kbd.Content>Esc</Kbd.Content>
                </Kbd>
              </Command.InputGroup.Suffix>
            </Command.InputGroup>

            <Command.List
              renderEmptyState={() => (
                <EmptyState size="sm">
                  <EmptyState.Header>
                    <EmptyState.Media variant="icon">
                      <Glyph name="search" size={18} />
                    </EmptyState.Media>
                    <EmptyState.Title>{tx("shell.commandEmpty")}</EmptyState.Title>
                  </EmptyState.Header>
                </EmptyState>
              )}
              onAction={runAction}
            >
              <Command.Group heading={tx("shell.commandActions")}>
                <Command.Item id="act:new" textValue={t("nav.newReminder")}>
                  <Glyph name="plus" size={16} />
                  <span>{t("nav.newReminder")}</span>
                </Command.Item>
                <Command.Item id="act:refresh" textValue={t("nav.refresh")}>
                  <Glyph name="refresh" size={16} />
                  <span>{t("nav.refresh")}</span>
                </Command.Item>
              </Command.Group>

              <Command.Group heading={tx("shell.commandNavigation")}>
                <Command.Item id="nav:overview" textValue={t("nav.overview")}>
                  <Glyph name="squares" size={16} />
                  <span>{t("nav.overview")}</span>
                  {pathname === "/" && (
                    <Chip className="ms-auto" size="sm" variant="soft" color="accent">
                      <Chip.Label>{tx("shell.currentPage")}</Chip.Label>
                    </Chip>
                  )}
                </Command.Item>
                <Command.Item id="nav:reminders" textValue={t("nav.reminders")}>
                  <Glyph name="bell" size={16} />
                  <span>{t("nav.reminders")}</span>
                  {pathname === "/tasks" && (
                    <Chip className="ms-auto" size="sm" variant="soft" color="accent">
                      <Chip.Label>{tx("shell.currentPage")}</Chip.Label>
                    </Chip>
                  )}
                </Command.Item>
                <Command.Item id="nav:deliveries" textValue={t("nav.deliveries")}>
                  <Glyph name="inbox" size={16} />
                  <span>{t("nav.deliveries")}</span>
                  {pathname === "/deliveries" && (
                    <Chip className="ms-auto" size="sm" variant="soft" color="accent">
                      <Chip.Label>{tx("shell.currentPage")}</Chip.Label>
                    </Chip>
                  )}
                </Command.Item>
                <Command.Item id="nav:settings" textValue={t("nav.settings")}>
                  <Glyph name="gear" size={16} />
                  <span>{t("nav.settings")}</span>
                  {pathname === "/settings" && (
                    <Chip className="ms-auto" size="sm" variant="soft" color="accent">
                      <Chip.Label>{tx("shell.currentPage")}</Chip.Label>
                    </Chip>
                  )}
                </Command.Item>
              </Command.Group>

              <Command.Group heading={tx("shell.commandPreferences")}>
                {(["system", "light", "dark"] as const).map((mode) => (
                  <Command.Item
                    key={mode}
                    id={`theme:${mode}`}
                    textValue={`${tx("shell.themeLabel")} ${t(`theme.${mode}`)}`}
                  >
                    <Glyph
                      name={mode === "light" ? "sun" : mode === "dark" ? "moon" : "display"}
                      size={16}
                    />
                    <span>{`${tx("shell.themeLabel")}: ${t(`theme.${mode}`)}`}</span>
                    {theme === mode && <Glyph name="check" size={14} className="text-accent ms-auto" />}
                  </Command.Item>
                ))}
                <Command.Item
                  id="lang:zh-CN"
                  textValue={`${tx("shell.languageLabel")} ${t("language.simplifiedChineseNative")}`}
                >
                  <Glyph name="languages" size={16} />
                  <span>{t("language.simplifiedChineseNative")}</span>
                  {locale === "zh-CN" && <Glyph name="check" size={14} className="text-accent ms-auto" />}
                </Command.Item>
                <Command.Item
                  id="lang:zh-TW"
                  textValue={`${tx("shell.languageLabel")} ${t("language.traditionalChineseNative")}`}
                >
                  <Glyph name="languages" size={16} />
                  <span>{t("language.traditionalChineseNative")}</span>
                  {locale === "zh-TW" && <Glyph name="check" size={14} className="text-accent ms-auto" />}
                </Command.Item>
                <Command.Item
                  id="lang:en"
                  textValue={`${tx("shell.languageLabel")} ${t("language.englishNative")}`}
                >
                  <Glyph name="languages" size={16} />
                  <span>{t("language.englishNative")}</span>
                  {locale === "en" && <Glyph name="check" size={14} className="text-accent ms-auto" />}
                </Command.Item>
              </Command.Group>
            </Command.List>

            <Command.Footer className="justify-between [&>div]:flex [&>div]:items-center">
              <div className="gap-3">
                <span className="flex items-center gap-1.5 text-xs">
                  <Kbd className="text-xs">
                    <Kbd.Abbr keyValue="up" />
                  </Kbd>
                  <Kbd className="text-xs">
                    <Kbd.Abbr keyValue="down" />
                  </Kbd>
                  <span className="text-muted">{tx("shell.commandNavigateHint")}</span>
                </span>
                <span className="flex items-center gap-1.5 text-xs">
                  <Kbd className="text-xs">
                    <Kbd.Content>⏎</Kbd.Content>
                  </Kbd>
                  <span className="text-muted">{tx("shell.commandSelectHint")}</span>
                </span>
              </div>
              <span className="text-muted text-xs">Rubidium</span>
            </Command.Footer>
          </Command.Dialog>
        </Command.Container>
      </Command.Backdrop>
    </Command>
  );
}
