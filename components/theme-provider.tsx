"use client";

import { Button, Dropdown, Label } from "@heroui/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";

export type ThemeMode = "system" | "light" | "dark";

const THEME_STORAGE_KEY = "rubidium_theme";
const THEME_MODES: ThemeMode[] = ["system", "light", "dark"];
const listeners = new Set<() => void>();

function readStoredTheme(): ThemeMode {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") return raw;
  } catch {
    // Storage access blocked
  }
  return "system";
}

function subscribeTheme(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

type ThemeContextValue = {
  theme: ThemeMode;
  setTheme: (next: ThemeMode) => void;
  cycleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useSyncExternalStore<ThemeMode>(subscribeTheme, readStoredTheme, () => "system");

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const setTheme = useCallback((next: ThemeMode) => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.theme = next;
    for (const listener of listeners) listener();
  }, []);

  const cycleTheme = useCallback(() => {
    const index = THEME_MODES.indexOf(theme);
    setTheme(THEME_MODES[(index + 1) % THEME_MODES.length]);
  }, [setTheme, theme]);

  const value = useMemo(() => ({ theme, setTheme, cycleTheme }), [theme, setTheme, cycleTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used within ThemeProvider");
  return context;
}

export function ThemeToggle({
  compact = false,
  fullWidth = false,
  placement,
}: {
  compact?: boolean;
  fullWidth?: boolean;
  placement?: "top start" | "bottom end" | "bottom start";
}) {
  const { theme, setTheme } = useTheme();
  const { t, tx } = useTranslations();

  const iconName = theme === "light" ? "sun" : theme === "dark" ? "moon" : "display";
  const label =
    theme === "light" ? t("theme.light") : theme === "dark" ? t("theme.dark") : t("theme.system");

  return (
    <Dropdown>
      <Button
        aria-label={`${tx("shell.themeLabel")}: ${label}`}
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
          <Glyph name={iconName} size={17} />
          {!compact && <span className="truncate text-sm">{label}</span>}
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
          aria-label={tx("shell.themeLabel")}
          selectedKeys={new Set([theme])}
          selectionMode="single"
          onAction={(key) => {
            if (key === "system" || key === "light" || key === "dark") setTheme(key);
          }}
        >
          <Dropdown.Item id="system" textValue={t("theme.system")}>
            <Glyph name="display" size={15} className="text-muted" />
            <Label>{t("theme.system")}</Label>
            <Dropdown.ItemIndicator />
          </Dropdown.Item>
          <Dropdown.Item id="light" textValue={t("theme.light")}>
            <Glyph name="sun" size={15} className="text-muted" />
            <Label>{t("theme.light")}</Label>
            <Dropdown.ItemIndicator />
          </Dropdown.Item>
          <Dropdown.Item id="dark" textValue={t("theme.dark")}>
            <Glyph name="moon" size={15} className="text-muted" />
            <Label>{t("theme.dark")}</Label>
            <Dropdown.ItemIndicator />
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
