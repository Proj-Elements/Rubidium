"use client";

import { Button, Dropdown, Label, Tooltip } from "@heroui/react";
import type { Locale } from "@/lib/i18n";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale, t } = useTranslations();

  const currentLabel =
    locale === "zh-CN"
      ? t("language.simplifiedChineseNative")
      : locale === "zh-TW"
        ? t("language.traditionalChineseNative")
        : t("language.englishNative");

  return (
    <Dropdown>
      <Tooltip>
        <Button
          aria-label={t("language.select")}
          isIconOnly={compact}
          size="sm"
          variant="ghost"
          className={compact ? "size-9" : "justify-start gap-2"}
        >
          <Glyph name="languages" size={16} />
          {!compact && <span className="text-xs font-medium">{currentLabel}</span>}
        </Button>
        <Tooltip.Content>{t("language.select")}</Tooltip.Content>
      </Tooltip>
      <Dropdown.Popover className="min-w-[168px]" placement="top start">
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
          </Dropdown.Item>
          <Dropdown.Item id="zh-TW" textValue={t("language.traditionalChineseNative")}>
            <Label>{t("language.traditionalChineseNative")}</Label>
          </Dropdown.Item>
          <Dropdown.Item id="en" textValue={t("language.englishNative")}>
            <Label>{t("language.englishNative")}</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
