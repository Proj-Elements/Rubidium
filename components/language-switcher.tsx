"use client";

import { Button, Dropdown, Label } from "@heroui/react";
import type { Locale } from "@/lib/i18n";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";

export function LanguageSwitcher({
  compact = false,
  fullWidth = false,
  placement,
}: {
  compact?: boolean;
  fullWidth?: boolean;
  placement?: "top start" | "bottom end" | "bottom start";
}) {
  const { locale, setLocale, t } = useTranslations();

  const currentLabel =
    locale === "zh-CN"
      ? t("language.simplifiedChineseNative")
      : locale === "zh-TW"
        ? t("language.traditionalChineseNative")
        : t("language.englishNative");

  return (
    <Dropdown>
      <Button
        aria-label={t("language.select")}
        fullWidth={!compact && fullWidth}
        isIconOnly={compact}
        size="md"
        variant="ghost"
        className={
          compact
            ? "text-muted hover:text-foreground size-9 rounded-full"
            : fullWidth
              ? "text-muted hover:text-foreground h-9 justify-between gap-2 rounded-xl px-2.5 font-normal"
              : "text-muted hover:text-foreground h-9 justify-start gap-2 rounded-xl px-2.5 font-normal"
        }
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <Glyph name="languages" size={17} />
          {!compact && <span className="truncate text-sm">{currentLabel}</span>}
        </span>
        {!compact && fullWidth && (
          <Glyph name="chevronDown" size={13} className="text-muted/70 shrink-0" />
        )}
      </Button>
      <Dropdown.Popover
        className="min-w-[168px]"
        placement={placement ?? (fullWidth ? "top start" : "bottom end")}
      >
        <Dropdown.Menu
          aria-label={t("language.select")}
          selectedKeys={new Set([locale])}
          selectionMode="single"
          onAction={(key) => {
            const next = String(key) as Locale;
            if (next === "zh-CN" || next === "zh-TW" || next === "en") setLocale(next);
          }}
        >
          <Dropdown.Item id="zh-CN" textValue={t("language.simplifiedChineseNative")}>
            <Label>{t("language.simplifiedChineseNative")}</Label>
            <Dropdown.ItemIndicator />
          </Dropdown.Item>
          <Dropdown.Item id="zh-TW" textValue={t("language.traditionalChineseNative")}>
            <Label>{t("language.traditionalChineseNative")}</Label>
            <Dropdown.ItemIndicator />
          </Dropdown.Item>
          <Dropdown.Item id="en" textValue={t("language.englishNative")}>
            <Label>{t("language.englishNative")}</Label>
            <Dropdown.ItemIndicator />
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
