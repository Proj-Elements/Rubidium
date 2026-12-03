"use client";

import {
  AlertDialog,
  Breadcrumbs,
  Button,
  Kbd,
  Spinner,
  Tooltip,
} from "@heroui/react";
import { AppLayout, Navbar, Sidebar, useSidebar } from "@heroui-pro/react";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Brand } from "./brand";
import { Glyph, type IconName } from "./icons";
import { LanguageSwitcher } from "./language-switcher";
import { useTranslations } from "./locale-provider";
import { ThemeToggle } from "./theme-provider";
import { useNavigationGuard } from "./use-unsaved";

const SOURCE_REPO_URL = "https://github.com/Proj-Elements/Rubidium";

interface NavItem {
  id: string;
  href: string;
  icon: IconName;
  labelKey: "nav.overview" | "nav.reminders" | "nav.deliveries" | "nav.settings";
  pageKey: "page.overview" | "page.reminders" | "page.deliveries" | "page.settings";
}

const NAV_ITEMS: NavItem[] = [
  { id: "overview", href: "/", icon: "squares", labelKey: "nav.overview", pageKey: "page.overview" },
  { id: "reminders", href: "/tasks", icon: "bell", labelKey: "nav.reminders", pageKey: "page.reminders" },
  { id: "deliveries", href: "/deliveries", icon: "inbox", labelKey: "nav.deliveries", pageKey: "page.deliveries" },
  { id: "settings", href: "/settings", icon: "gear", labelKey: "nav.settings", pageKey: "page.settings" },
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
  const { isOpen: sidebarIsOpen } = useSidebar();
  const collapsed = !isMobile && !sidebarIsOpen;

  return (
    <>
      <Sidebar.Header className={collapsed ? "items-center justify-center px-0 py-3" : "px-3 py-3"}>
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

      <Sidebar.Footer className={collapsed ? "items-center gap-2 px-1 pb-4" : "gap-3 px-3 pb-4"}>
        <div
          className={
            collapsed
              ? "flex flex-col items-center gap-1"
              : "flex flex-wrap items-center justify-between gap-1"
          }
        >
          <LanguageSwitcher compact={collapsed} />
          <ThemeToggle compact={collapsed} />
        </div>

        <Sidebar.Menu aria-label={tx("shell.systemSection")}>
          <Sidebar.MenuItem
            href={SOURCE_REPO_URL}
            id="source-repo"
            rel="noopener noreferrer"
            target="_blank"
            textValue={tx("shell.sourceRepo")}
            tooltip={collapsed ? tx("shell.sourceRepo") : undefined}
          >
            <Sidebar.MenuIcon>
              <Glyph name="link" size={16} />
            </Sidebar.MenuIcon>
            <Sidebar.MenuLabel>{tx("shell.sourceRepo")}</Sidebar.MenuLabel>
          </Sidebar.MenuItem>

          <Sidebar.MenuItem
            id="sign-out"
            textValue={t("common.signOut")}
            tooltip={collapsed ? t("common.signOut") : undefined}
            onAction={onRequestSignOut}
          >
            <Sidebar.MenuIcon>
              <Glyph name="logout" size={16} />
            </Sidebar.MenuIcon>
            <Sidebar.MenuLabel>{t("common.signOut")}</Sidebar.MenuLabel>
          </Sidebar.MenuItem>
        </Sidebar.Menu>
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
  const pathname = usePathname();
  const router = useRouter();
  const { t, tx } = useTranslations();
  const { guardNavigation } = useNavigationGuard();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const currentNav = NAV_ITEMS.find((item) => item.href === pathname) ?? NAV_ITEMS[0];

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
            <Navbar.Header className="mx-auto w-full max-w-[82rem] px-2 sm:px-4">
              <AppLayout.MenuToggle aria-label={t("nav.open")} />
              <Sidebar.Trigger aria-label={sidebarOpen ? t("nav.collapse") : t("nav.expand")} />

              <Breadcrumbs className="min-w-0">
                <Breadcrumbs.Item className="min-w-0 no-underline">
                  <span className="text-muted hidden text-xs sm:inline">{t("nav.workspace")}</span>
                </Breadcrumbs.Item>
                <Breadcrumbs.Item className="min-w-0 font-semibold no-underline">
                  <span className="truncate">{t(currentNav.pageKey)}</span>
                </Breadcrumbs.Item>
              </Breadcrumbs>

              <Navbar.Spacer />

              <Navbar.Content className="gap-2">
                <Button
                  aria-label={tx("shell.quickActions")}
                  className="hidden h-9 gap-2 px-2.5 text-xs font-normal sm:inline-flex"
                  size="sm"
                  variant="outline"
                  onPress={onOpenCommandPalette}
                >
                  <Glyph name="search" size={14} className="text-muted" />
                  <span className="text-muted">{tx("shell.quickActions")}</span>
                  <Kbd className="text-[11px]">
                    <Kbd.Abbr keyValue="command" />
                    <Kbd.Content>K</Kbd.Content>
                  </Kbd>
                </Button>

                <Tooltip>
                  <Button
                    isIconOnly
                    aria-label={tx("shell.quickActions")}
                    className="sm:hidden"
                    size="sm"
                    variant="ghost"
                    onPress={onOpenCommandPalette}
                  >
                    <Glyph name="search" size={16} />
                  </Button>
                  <Tooltip.Content>{tx("shell.quickActions")}</Tooltip.Content>
                </Tooltip>

                <Tooltip>
                  <Button
                    isIconOnly
                    aria-label={t("nav.refresh")}
                    size="sm"
                    variant="ghost"
                    onPress={onRefresh}
                  >
                    {isSyncing ? <Spinner size="sm" /> : <Glyph name="refresh" size={16} />}
                  </Button>
                  <Tooltip.Content>{isSyncing ? t("common.syncing") : t("nav.refresh")}</Tooltip.Content>
                </Tooltip>

                <Button size="sm" variant="primary" onPress={onNewReminder}>
                  <Glyph name="plus" size={15} />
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
