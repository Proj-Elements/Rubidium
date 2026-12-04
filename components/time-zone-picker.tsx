"use client";

import { Button, Description, Label, ListBox, Popover, ScrollShadow, SearchField } from "@heroui/react";
import { useMemo, useState } from "react";
import { SCHEDULE_TIME_ZONE } from "@/lib/types";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";

const FALLBACK_ZONES = [
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Asia/Hong_Kong",
  "Asia/Taipei",
  "Asia/Singapore",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "UTC",
];

function zoneOffsetLabel(zone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      timeZoneName: "shortOffset",
    }).formatToParts(new Date());
    return parts.find((part) => part.type === "timeZoneName")?.value ?? "";
  } catch {
    return "";
  }
}

function getAllTimeZones(): Array<{ id: string; offset: string }> {
  let zones: string[];
  try {
    zones =
      typeof Intl.supportedValuesOf === "function"
        ? Intl.supportedValuesOf("timeZone")
        : FALLBACK_ZONES;
  } catch {
    zones = FALLBACK_ZONES;
  }
  if (!zones.includes(SCHEDULE_TIME_ZONE)) zones = [SCHEDULE_TIME_ZONE, ...zones];
  if (!zones.includes("UTC")) zones = [...zones, "UTC"];
  return zones.map((id) => ({ id, offset: zoneOffsetLabel(id) }));
}

export function TimeZonePicker({
  id,
  label,
  description,
  value,
  onChange,
  variant = "primary",
  isDisabled = false,
  className = "",
}: {
  id?: string;
  label?: string;
  description?: string;
  value: string;
  onChange: (zone: string) => void;
  variant?: "primary" | "secondary";
  isDisabled?: boolean;
  className?: string;
}) {
  const { t } = useTranslations();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const allZones = useMemo(() => getAllTimeZones(), []);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return allZones;
    return allZones.filter(
      (item) =>
        item.id.toLowerCase().includes(term) || item.offset.toLowerCase().includes(term),
    );
  }, [allZones, query]);

  const currentOffset = useMemo(() => zoneOffsetLabel(value), [value]);

  return (
    <div className={`flex flex-col gap-1.5 ${className}`.trim()}>
      {label && <Label htmlFor={id}>{label}</Label>}
      <Popover
        isOpen={isOpen}
        onOpenChange={(open) => {
          setIsOpen(open);
          if (!open) setQuery("");
        }}
      >
        <Button
          id={id}
          aria-label={label ?? t("timezone.label")}
          isDisabled={isDisabled}
          variant={variant === "secondary" ? "secondary" : "outline"}
          className="h-9 w-full justify-between px-3 font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Glyph name="globe" size={15} className="text-muted" />
            <span className="truncate text-sm">{value || SCHEDULE_TIME_ZONE}</span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {currentOffset && (
              <span className="text-muted text-xs tabular-nums">{currentOffset}</span>
            )}
            <Glyph name="chevronDown" size={14} className="text-muted" />
          </span>
        </Button>
        <Popover.Content className="w-[min(22rem,calc(100vw-2rem))] p-2" placement="bottom start">
          <Popover.Dialog className="flex flex-col gap-2 outline-none">
            <SearchField
              aria-label={t("timezone.searchIana")}
              autoFocus
              fullWidth
              value={query}
              variant="secondary"
              onChange={setQuery}
            >
              <SearchField.Group>
                <SearchField.SearchIcon />
                <SearchField.Input placeholder={t("timezone.search")} />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>
            <ScrollShadow hideScrollBar className="max-h-60 overflow-y-auto">
              {filtered.length === 0 ? (
                <div className="text-muted py-6 text-center text-xs">
                  {t("timezone.noneFound")}
                </div>
              ) : (
                <ListBox
                  aria-label={t("timezone.label")}
                  selectedKeys={new Set([value])}
                  selectionMode="single"
                  onSelectionChange={(keys) => {
                    if (keys === "all") return;
                    const next = Array.from(keys)[0];
                    if (!next) return;
                    onChange(String(next));
                    setIsOpen(false);
                    setQuery("");
                  }}
                >
                  {filtered.slice(0, 120).map((zone) => (
                    <ListBox.Item key={zone.id} id={zone.id} textValue={zone.id}>
                      <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                        <span className="truncate text-sm">{zone.id}</span>
                        {zone.offset && (
                          <span className="text-muted shrink-0 text-xs tabular-nums">
                            {zone.offset}
                          </span>
                        )}
                      </div>
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              )}
            </ScrollShadow>
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
      {description && <Description>{description}</Description>}
    </div>
  );
}
