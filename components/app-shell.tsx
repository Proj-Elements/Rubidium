"use client";

import { AlertDialog, Button, Kbd, Spinner, Tooltip } from "@heroui/react";
import { AppLayout, Navbar, Sidebar, useSidebar } from "@heroui-pro/react";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Brand } from "./brand";
import { Glyph, type IconName } from "./icons";
import { LanguageSwitcher } from "./language-switcher";
import { useTranslations } from "./locale-provider";
import { ThemeToggle } from "./theme-provider";
import { useNavigationGuard } from "./use-unsaved";

interface NavItem {
  id: string;
  href: string;
  icon: IconName;
  labelKey: "nav.overview" | "nav.reminders" | "nav.deliveries" | "nav.settings";
}

const NAV_ITEMS: NavItem[] = [
  { id: "overview", href: "/", icon: "squares", labelKey: "nav.overview" },
  { id: "reminders", href: "/tasks", icon: "bell", labelKey: "nav.reminders" },
  { id: "deliveries", href: "/deliveries", icon: "inbox", labelKey: "nav.deliveries" },
  { id: "settings", href: "/settings", icon: "gear", labelKey: "nav.settings" },
];

function SidebarNavigationContent({
  onRequestSignOut,
  isMobile = false,
}: {
  onRequestSignOut: () => void;
  isMobile?: boolean;
}) {
  const pathname = usePathname();
  const { t, tx } = useTranslations();
  const { isOpen: sidebarIsOpen, setMobileOpen } = useSidebar();
  const collapsed = !isMobile && !sidebarIsOpen;

  return (
    <>
      <Sidebar.Header
        className={collapsed ? "items-center justify-center px-0 pt-5 pb-4" : "px-4 pt-5 pb-4"}
      >
        <Brand compact={collapsed} />
      </Sidebar.Header>

      <Sidebar.Content>
        <Sidebar.Group>
          {!collapsed && <Sidebar.GroupLabel>{tx("shell.navigationSection")}</Sidebar.GroupLabel>}
          <Sidebar.Menu aria-label={t("nav.main")}>
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href;
              const label = t(item.labelKey);
              return (
                <Sidebar.MenuItem
                  key={item.id}
                  href={item.href}
                  id={item.id}
                  isCurrent={active}
                  textValue={label}
                  tooltip={collapsed ? label : undefined}
                >
                  <Sidebar.MenuIcon>
                    <Glyph name={item.icon} size={17} />
                  </Sidebar.MenuIcon>
                  <Sidebar.MenuLabel>{label}</Sidebar.MenuLabel>
                </Sidebar.MenuItem>
              );
            })}
          </Sidebar.Menu>
        </Sidebar.Group>
      </Sidebar.Content>

      <Sidebar.Footer className={collapsed ? "items-center px-1.5 pb-5" : "px-3 pb-5"}>
        {collapsed ? (
          <Tooltip delay={350}>
            <Button
              isIconOnly
              aria-label={t("common.signOut")}
              className="rb-sidebar-compact-action rb-sign-out-btn rounded-xl"
              size="md"
              variant="danger-soft"
              onPress={onRequestSignOut}
            >
              <Glyph name="logout" size={16} />
            </Button>
            <Tooltip.Content>{t("common.signOut")}</Tooltip.Content>
          </Tooltip>
        ) : (
          <Button
            fullWidth
            className="rb-sign-out-btn h-10 justify-start gap-3 rounded-xl px-2 font-medium"
            variant="danger-soft"
            onPress={() => {
              if (isMobile) setMobileOpen(false);
              onRequestSignOut();
            }}
          >
            <span className="inline-flex size-5 shrink-0 items-center justify-center">
              <Glyph name="logout" size={16} />
            </span>
            <span>{t("common.signOut")}</span>
          </Button>
        )}
      </Sidebar.Footer>
    </>
  );
}

export function AppShell({
  children,
  onNewReminder,
  onRefresh,
  onOpenCommandPalette,
  onSignOut,
  isSyncing,
}: {
  children: ReactNode;
  onNewReminder: () => void;
  onRefresh: () => void;
  onOpenCommandPalette: () => void;
  onSignOut: () => Promise<void>;
  isSyncing: boolean;
}) {
  const router = useRouter();
  const { t, tx } = useTranslations();
  const { guardNavigation } = useNavigationGuard();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  return (
    <>
      <a className="skip-link" href="#workspace-main">
        {t("nav.skipToMain")}
      </a>

      <AppLayout
        className="rb-app-layout"
        data-state={sidebarOpen ? "expanded" : "collapsed"}
        navigate={(href) => guardNavigation(() => router.push(href))}
        sidebarCollapsible="icon"
        sidebarOpen={sidebarOpen}
        onSidebarOpenChange={setSidebarOpen}
        navbar={
          <Navbar className="rb-navbar" maxWidth="full">
            <Navbar.Header className="rb-navbar-header">
              <AppLayout.MenuToggle aria-label={t("nav.open")} />
              <Sidebar.Trigger
                aria-label={sidebarOpen ? t("nav.collapse") : t("nav.expand")}
                className="-ms-1.5 size-9"
              />

              <Navbar.Spacer />

              <Navbar.Content className="gap-1 sm:gap-2">
                <Button
                  aria-label={tx("shell.quickActions")}
                  className="bg-surface/90 text-muted hover:text-foreground border-border/80 hidden h-9 w-52 justify-between rounded-full border px-3.5 text-xs font-normal shadow-xs sm:inline-flex md:w-64"
                  size="md"
                  variant="ghost"
                  onPress={onOpenCommandPalette}
                >
                  <span className="flex items-center gap-2">
                    <Glyph name="search" size={14} />
                    <span>{tx("shell.quickActions")}</span>
                  </span>
                  <Kbd className="text-[11px]">
                    <Kbd.Abbr keyValue="command" />
                    <Kbd.Content>K</Kbd.Content>
                  </Kbd>
                </Button>

                <Tooltip>
                  <Button
                    isIconOnly
                    aria-label={tx("shell.quickActions")}
                    className="text-muted hover:text-foreground size-9 rounded-full sm:hidden"
                    size="md"
                    variant="ghost"
                    onPress={onOpenCommandPalette}
                  >
                    <Glyph name="search" size={17} />
                  </Button>
                  <Tooltip.Content>{tx("shell.quickActions")}</Tooltip.Content>
                </Tooltip>

                <ThemeToggle compact placement="bottom end" />
                <LanguageSwitcher compact placement="bottom end" />

                <Tooltip>
                  <Button
                    isIconOnly
                    aria-label={t("nav.refresh")}
                    className="rb-navbar-refresh text-muted hover:text-foreground size-9 rounded-full"
                    size="md"
                    variant="ghost"
                    onPress={onRefresh}
                  >
                    {isSyncing ? <Spinner size="sm" /> : <Glyph name="refresh" size={17} />}
                  </Button>
                  <Tooltip.Content>{isSyncing ? t("common.syncing") : t("nav.refresh")}</Tooltip.Content>
                </Tooltip>

                <Button size="md" variant="primary" onPress={onNewReminder}>
                  <Glyph name="plus" size={16} />
                  <span>{t("nav.newReminder")}</span>
                </Button>
              </Navbar.Content>
            </Navbar.Header>
          </Navbar>
        }
        sidebar={
          <>
            <Sidebar className="rb-sidebar">
              <SidebarNavigationContent onRequestSignOut={() => setConfirmSignOut(true)} />
              <Sidebar.Rail />
            </Sidebar>
            <Sidebar.Mobile>
              <SidebarNavigationContent isMobile onRequestSignOut={() => setConfirmSignOut(true)} />
            </Sidebar.Mobile>
          </>
        }
      >
        <div id="workspace-main" tabIndex={-1} className="rb-main-container outline-none">
          {children}
        </div>
      </AppLayout>

      <AlertDialog.Backdrop isOpen={confirmSignOut} onOpenChange={setConfirmSignOut}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning" />
              <AlertDialog.Heading>{t("common.signOutTitle")}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p className="text-muted text-sm leading-relaxed">{t("common.signOutDescription")}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="outline" onPress={() => setConfirmSignOut(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                isPending={signingOut}
                variant="danger"
                onPress={async () => {
                  setSigningOut(true);
                  try {
                    await onSignOut();
                    setConfirmSignOut(false);
                  } finally {
                    setSigningOut(false);
                  }
                }}
              >
                {t("common.signOut")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </>
  );
}
