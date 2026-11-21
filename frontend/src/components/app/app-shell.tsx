"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight, BadgeCheck, Bot, ChartColumn, Clock3, CornerDownLeft, Film, Gamepad2, ListChecks, ListOrdered, LogOut, Play, Plus, Radio, Scissors, Search, Settings, Share2, Shield, Sparkles, Target, UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { signOut, useSession } from "@/lib/auth-client";
import { resetAnalytics } from "@/lib/posthog";
import { useBillingSummary } from "@/hooks/use-billing-summary";
import type { BillingSummary } from "@/hooks/use-billing-summary";
import { useSocialAccess } from "@/hooks/use-social-access";
import { useFeatureFlags } from "@/hooks/use-feature-flags";
import { isFeatureOn } from "@/lib/feature-flags";
import { billingPlanMessageKey } from "@/lib/billing-plans";
import { getUpgradeState } from "@/components/billing/upgrade-prompt";
import { fetchGenerations, timeAgo, type GenerationSummary } from "@/lib/generations";
import { StatusBadge } from "@/components/app/status-badge";
import { Announcements } from "@/components/announcements";
import { ThemeToggle } from "@/components/theme-toggle";
import { availableWorkflows, useWorkflowsInfo } from "@/components/workflow-picker";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Kbd } from "@/components/ui/kbd";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { getPresenceRetryDelay, PRESENCE_HEARTBEAT_MS } from "@/lib/user-presence";

// `mobile: false` keeps an item out of the bottom mobile tab bar.
// `social: true` items only show when social publishing is enabled for the user.
// `flag` items only show when that feature flag is on for the user.
type NavItem = { href: string; labelKey: "create" | "live" | "gaming" | "library" | "editor" | "social" | "analytics" | "agents" | "settings"; icon: typeof Film; match: (path: string) => boolean; mobile?: boolean; social?: boolean; flag?: "gaming" };

const NAV: NavItem[] = [
  { href: "/create", labelKey: "create", icon: Sparkles, match: (p) => p === "/create" },
  { href: "/live", labelKey: "live", icon: Radio, match: (p) => p.startsWith("/live") },
  { href: "/gaming", labelKey: "gaming", icon: Gamepad2, match: (p) => p.startsWith("/gaming"), flag: "gaming" },
  { href: "/library", labelKey: "library", icon: Film, match: (p) => p.startsWith("/library") || p.startsWith("/list") || p.startsWith("/tasks") },
  { href: "/editor", labelKey: "editor", icon: Scissors, match: (p) => p.startsWith("/editor"), mobile: false },
  { href: "/settings/social", labelKey: "social", icon: Share2, match: (p) => p.startsWith("/settings/social"), social: true },
  { href: "/analytics", labelKey: "analytics", icon: ChartColumn, match: (p) => p.startsWith("/analytics"), social: true },
  { href: "/settings/api-keys", labelKey: "agents", icon: Bot, match: (p) => p.startsWith("/settings/api-keys"), mobile: false },
  { href: "/settings", labelKey: "settings", icon: Settings, match: (p) => p === "/settings" || p.startsWith("/settings/account") },
];

function initials(name?: string | null, email?: string | null) {
  const source = name?.trim() || email || "?";
  return source.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");
}

/** Signed-in application chrome: sidebar on desktop, tab bar on mobile, ⌘K palette everywhere. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations("shell");
  const { data: session, isPending: sessionPending } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [billing] = useBillingSummary(Boolean(session?.user));
  // The editor is a full-screen workspace with its own back button: no app
  // chrome there. Elements stay in place (hidden) so children keep their position.
  const immersive = /^\/tasks\/[^/]+\/edit/.test(pathname);
  const compact = immersive;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing = target?.closest("input, textarea, select, [contenteditable=true], [role=dialog]");
      if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        router.push("/create");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  // Children must keep the same tree position whether or not the session has
  // loaded — otherwise the page remounts and re-runs its initial fetches.
  const user = session?.user;
  const userId = user?.id;
  const admin = Boolean((user as { is_admin?: boolean } | undefined)?.is_admin);
  useEffect(() => {
    if (!userId) return;
    let disposed = false;
    let stopped = false;
    let pending = false;
    let consecutiveFailures = 0;
    let warned = false;
    let timer: number | undefined;
    const schedule = (delay: number) => {
      if (!disposed && !stopped) timer = window.setTimeout(() => void heartbeat(), delay);
    };
    const heartbeat = async () => {
      if (disposed || stopped || pending) return;
      if (document.visibilityState === "hidden") return;
      pending = true;
      let nextDelay = PRESENCE_HEARTBEAT_MS;
      try {
        const response = await fetch("/api/presence", { method: "POST", cache: "no-store" });
        if (response.status === 401) {
          stopped = true;
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        consecutiveFailures = 0;
        warned = false;
      } catch (error) {
        consecutiveFailures += 1;
        nextDelay = getPresenceRetryDelay(PRESENCE_HEARTBEAT_MS, consecutiveFailures);
        if (!warned) {
          console.warn("User presence tracking is unavailable; retrying", error);
          warned = true;
        }
      } finally {
        pending = false;
        schedule(nextDelay);
      }
    };
    const onVisibilityChange = () => {
      if (stopped) return;
      if (document.visibilityState === "visible") {
        if (timer !== undefined) window.clearTimeout(timer);
        void heartbeat();
      }
    };
    void heartbeat();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [userId]);
  const socialAccess = useSocialAccess(Boolean(user));
  const flags = useFeatureFlags(Boolean(user));
  const [liveNoticeState, setLiveNoticeState] = useState<{ userId: string; visible: boolean } | null>(null);
  const previousLiveNoticeUserId = useRef<string | null>(null);
  const labeled = NAV.map((item) => ({ ...item, label: t(`nav.${item.labelKey}`) }));
  const nav = labeled.filter((item) => (!item.social || socialAccess === true) && (!item.flag || isFeatureOn(flags, item.flag)));
  const adminItem = admin
    ? { href: "/admin", label: t("nav.admin"), mobileLabel: t("nav.adminShort"), icon: Shield, match: (p: string) => p.startsWith("/admin"), mobile: true }
    : null;
  const items = adminItem ? [...nav, adminItem] : nav;
  const mobileNav = items.filter((item) => item.mobile !== false);

  useEffect(() => {
    if (sessionPending) return;

    if (!userId) {
      const previousUserId = previousLiveNoticeUserId.current;
      if (previousUserId) {
        try {
          window.localStorage.removeItem(`supoclip:live-launch-shown:v1:${previousUserId}`);
        } catch {
          // A new login can still show the notice when browser storage is unavailable.
        }
      }
      previousLiveNoticeUserId.current = null;
      setLiveNoticeState(null);
      return;
    }

    if (previousLiveNoticeUserId.current === userId) return;
    previousLiveNoticeUserId.current = userId;
    const storageKey = `supoclip:live-launch-shown:v1:${userId}`;
    let alreadyShown = false;
    try {
      alreadyShown = window.localStorage.getItem(storageKey) === "1";
      if (!alreadyShown) window.localStorage.setItem(storageKey, "1");
    } catch {
      // The notice remains available for this visit when browser storage is blocked.
    }
    setLiveNoticeState({ userId, visible: !alreadyShown });
  }, [sessionPending, userId]);

  const dismissLiveNotice = () => {
    if (!userId) return;
    setLiveNoticeState({ userId, visible: false });
  };
  const showLiveNotice = Boolean(
    userId && !immersive && liveNoticeState?.userId === userId && liveNoticeState.visible,
  );

  return (
    <div data-app-shell={user ? "" : undefined} className={cn(user && "flex min-h-dvh bg-canvas")}>
      {user ? <aside
        className={cn(
          "sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-sidebar-border bg-sidebar",
          !immersive && "md:flex",
          compact ? "w-16 items-center px-2" : "w-60 px-3",
        )}
      >
        <Link href="/create" className={cn("flex h-14 items-center gap-2 font-display text-lg font-bold tracking-tight", compact ? "justify-center" : "px-2")}>
          <Image src="/logo.png" alt="" width={24} height={24} className="size-6" priority />
          {!compact && "SKUBI CLIPPING"}
        </Link>

        <SidebarLink compact={compact} href="/create" label={t("nav.newGeneration")} shortcut="N" className="mb-4 mt-1 bg-foreground text-background hover:bg-foreground/90 hover:text-background">
          <Plus className="size-4" />
        </SidebarLink>

        <nav aria-label={t("search.mainNav")} className="flex w-full flex-col gap-0.5">
          {items.map((item) => {
            const active = item.match(pathname);
            return (
              <SidebarLink key={item.href} compact={compact} href={item.href} label={item.label} active={active}>
                <item.icon className="size-4" />
              </SidebarLink>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className={cn(
            "mt-4 flex h-9 w-full items-center gap-2 rounded-lg border border-sidebar-border bg-background text-sm text-muted-foreground transition-colors hover:text-foreground",
            compact ? "justify-center px-0" : "px-2.5",
          )}
          aria-label={t("search.generations")}
        >
          <Search className="size-4 shrink-0" />
          {!compact && <><span className="flex-1 text-left">{t("search.label")}</span><Kbd>⌘K</Kbd></>}
        </button>

        <div className="mt-auto w-full space-y-2 pb-3">
          <Announcements key={user.id} userId={user.id} compact={compact} className="w-full" />
          {!compact && billing && <UsageCard billing={billing} />}
          <DesktopUserRow user={user} billing={billing} />
        </div>
      </aside> : null}

      <div className={cn(user && "flex min-w-0 flex-1 flex-col", user && !immersive && "pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0")}>
        {user && !immersive ? <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/80 px-4 backdrop-blur md:hidden">
          <Link href="/create" aria-label="SKUBI CLIPPING" className="flex shrink-0 items-center gap-2 whitespace-nowrap font-display text-lg font-bold tracking-tight">
            <Image src="/logo.png" alt="" width={22} height={22} className="size-[22px]" />
            <span className="hidden min-[400px]:inline">SKUBI CLIPPING</span>
          </Link>
          <div className="flex items-center gap-1">
            {billing && (
              <Link
                href="/settings#plan"
                aria-label={t("usage.mobileAccessible", { used: billing.usage_minutes ?? 0 })}
                className="inline-flex items-center gap-1 rounded-lg px-1.5 py-2 text-xs tabular-nums text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <Clock3 className="size-4" aria-hidden />
                <span>{billing.usage_minutes ?? 0}</span>
              </Link>
            )}
            <Announcements key={user.id} userId={user.id} compact />
            <ThemeToggle tooltipSide="bottom" className="rounded-lg p-2 hover:bg-accent [&_svg]:size-5" />
            <button type="button" onClick={() => setPaletteOpen(true)} aria-label={t("search.generations")} className="rounded-lg p-2 text-muted-foreground hover:bg-accent">
              <Search className="size-5" />
            </button>
            <ProfileMenu user={user} billing={billing} />
          </div>
        </header> : null}
        <Dialog
          open={showLiveNotice}
          onOpenChange={(open) => {
            if (!open) dismissLiveNotice();
          }}
        >
          <DialogContent
            showCloseButton={false}
            onEscapeKeyDown={(event) => event.preventDefault()}
            onInteractOutside={(event) => event.preventDefault()}
            className="max-h-[calc(100dvh-2rem)] max-w-lg gap-0 overflow-y-auto rounded-3xl border-brand/20 p-0 shadow-2xl dark:border-[#514a40]"
          >
            <div className="relative overflow-hidden bg-gradient-to-br from-brand/15 via-background to-amber-500/15 px-6 pb-6 pt-8 dark:from-[#292724] dark:via-[#211f1d] dark:to-[#302923] sm:px-8 sm:pb-8 sm:pt-10">
              <div aria-hidden className="pointer-events-none absolute -right-14 -top-20 size-56 rounded-full bg-brand/15 blur-3xl dark:bg-[#8b7964]/10" />
              <div className="relative mx-auto flex size-16 items-center justify-center rounded-2xl border border-red-500/25 bg-background/80 text-red-500 shadow-sm sm:size-20">
                <Radio className="size-8 sm:size-10" aria-hidden />
                <span className="absolute -right-1 -top-1 size-3 rounded-full border-2 border-background bg-red-500">
                  <span className="absolute inset-0 animate-ping rounded-full bg-red-500 opacity-50" />
                </span>
              </div>
              <div className="relative mt-5 text-center">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/20 bg-brand/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-brand dark:border-[#665c4f]/50 dark:bg-[#494238]/60 dark:text-[#d0c4b3]">
                  <span className="size-1.5 rounded-full bg-red-500" aria-hidden />
                  {t("liveLaunch.badge")}
                </span>
                <DialogTitle className="mx-auto mt-4 max-w-sm font-display text-2xl font-bold leading-tight tracking-tight sm:text-3xl">
                  {t("liveLaunch.title")}
                </DialogTitle>
                <DialogDescription className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">
                  {t("liveLaunch.description")}
                </DialogDescription>
              </div>
              <div className="relative mt-6 grid grid-cols-1 gap-2 text-left sm:grid-cols-3">
                {(["intervals", "highlights", "styles"] as const).map((feature) => (
                  <div key={feature} className="flex items-center gap-2 rounded-xl border border-border/70 bg-background/70 px-3 py-2.5 text-xs font-medium leading-snug sm:flex-col sm:items-start sm:text-center dark:border-white/10 dark:bg-[#292724]/70">
                    <span className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${feature === "intervals" ? "bg-red-500/10 text-red-500" : "bg-brand/10 text-brand dark:bg-[#494238]/70 dark:text-[#c5b8a7]"}`}>
                      {feature === "intervals" ? <Radio className="size-3.5" aria-hidden /> : feature === "highlights" ? <Sparkles className="size-3.5" aria-hidden /> : <Target className="size-3.5" aria-hidden />}
                    </span>
                    <span>{t(`liveLaunch.features.${feature}`)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex flex-col-reverse gap-2 border-t bg-background p-4 sm:flex-row sm:justify-end sm:p-5 dark:border-white/10 dark:bg-[#211f1d]">
              <button
                type="button"
                onClick={dismissLiveNotice}
                className="inline-flex h-11 items-center justify-center rounded-xl px-4 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("liveLaunch.dismiss")}
              </button>
              <Link
                href="/live"
                onClick={dismissLiveNotice}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-md shadow-brand/20 transition-all hover:-translate-y-0.5 hover:bg-brand/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 dark:bg-[#6b5d4c] dark:text-[#f4eee5] dark:shadow-[#6b5d4c]/20 dark:hover:bg-[#80705c] dark:focus-visible:ring-[#a89070]"
              >
                <Radio className="size-4" aria-hidden />
                {t("liveLaunch.go")}
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
          </DialogContent>
        </Dialog>
        {children}
      </div>

      {user && !immersive ? <nav aria-label={t("search.mobileNav")} style={{ gridTemplateColumns: `repeat(${mobileNav.length}, minmax(0, 1fr))` }} className="fixed inset-x-0 bottom-0 z-40 grid border-t bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {mobileNav.map((item) => {
          const active = item.match(pathname);
          return (
            <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined}
              className={cn("flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium", active ? "text-foreground" : "text-muted-foreground")}>
              <item.icon className={cn("size-5", active && "text-brand")} />{"mobileLabel" in item ? item.mobileLabel : item.label}
            </Link>
          );
        })}
      </nav> : null}

      {user ? <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} /> : null}
    </div>
  );
}

function SidebarLink({ href, label, active, compact, shortcut, className, children }: {
  href: string; label: string; active?: boolean; compact: boolean; shortcut?: string; className?: string; children: React.ReactNode;
}) {
  const link = (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      aria-label={compact ? label : undefined}
      className={cn(
        "flex h-9 w-full items-center gap-2.5 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        compact ? "justify-center" : "px-2.5",
        active ? "bg-background text-foreground shadow-xs ring-1 ring-sidebar-border" : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
        className,
      )}
    >
      {children}
      {!compact && <span className="flex-1">{label}</span>}
      {!compact && shortcut && <span className="text-[11px] opacity-60">{shortcut}</span>}
    </Link>
  );
  if (!compact) return link;
  return <Tooltip><TooltipTrigger asChild>{link}</TooltipTrigger><TooltipContent side="right">{label}</TooltipContent></Tooltip>;
}

function UsageCard({ billing }: { billing: NonNullable<ReturnType<typeof useBillingSummary>[0]> }) {
  const t = useTranslations("shell");
  const tCommon = useTranslations("common");
  const limit = billing.minute_limit ?? null;
  const used = billing.usage_minutes ?? 0;
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
  const upgrade = getUpgradeState(billing);
  const expiredAdminPlan =
    billing.subscription_provider === "admin" && billing.subscription_status === "expired";
  const nudge = !billing.monetization_enabled || billing.subscription_provider === "admin"
    ? null
    : !upgrade?.isPaid
      ? t("usage.pickPlan")
      : upgrade.nextPlan && (upgrade.atLimit || upgrade.nearLimit)
        ? t("usage.moreWith", { name: tCommon(`plans.${billingPlanMessageKey(upgrade.nextPlan.id)}`) })
        : null;
  return (
    <Link href="/settings#plan" className="group block rounded-xl border border-sidebar-border bg-background p-3 text-xs transition-colors hover:border-foreground/20">
      <div className="flex items-center justify-between">
        <span className="font-semibold">{tCommon(`plans.${billingPlanMessageKey(billing.plan)}`)}</span>
        <span className="text-muted-foreground tabular-nums">
          {limit ? t("usage.minutesOf", { used, limit }) : t("usage.minutes", { used })}
        </span>
      </div>
      {limit ? (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      {nudge ? (
        <p className="mt-2 flex items-center gap-1 font-medium text-foreground">
          {nudge}
          <ArrowRight className="ml-auto size-3 transition-transform group-hover:translate-x-0.5" />
        </p>
      ) : (
        <p className="mt-2 text-muted-foreground">
          {expiredAdminPlan
            ? t("usage.adminExpired")
            : limit && upgrade?.remaining !== null
              ? t("usage.minutesLeft", { count: upgrade?.remaining ?? 0 })
              : t("usage.minutesThisMonth")}
        </p>
      )}
    </Link>
  );
}

function DesktopUserRow({
  user,
  billing,
}: {
  user: NonNullable<ReturnType<typeof useSession>["data"]>["user"];
  billing: BillingSummary | null;
}) {
  const t = useTranslations("shell");

  return (
    <div data-testid="desktop-profile-row" className="flex items-center gap-2 px-1.5 py-1">
      <ProfileMenu user={user} placement="sidebar" billing={billing} />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-sm font-medium">{user.name || t("user.creator")}</p>
        <p className="truncate text-xs text-muted-foreground">{user.email}</p>
      </div>
      <ThemeToggle tooltipSide="top" />
    </div>
  );
}

function ProfileMenu({ user, placement = "header", billing }: {
  user: NonNullable<ReturnType<typeof useSession>["data"]>["user"];
  placement?: "header" | "sidebar";
  billing: BillingSummary | null;
}) {
  const t = useTranslations("shell");
  const tCommon = useTranslations("common");
  const { handleSignOut, signingOut } = useSignOutAction(user.id);
  const sidebar = placement === "sidebar";
  const profilePlan = billing?.profile_plan ?? billing?.plan;
  const profileProvider = billing?.profile_subscription_provider ?? billing?.subscription_provider;
  const profileStatus = billing?.profile_subscription_status ?? billing?.subscription_status;
  const activePlan = profileProvider === "admin" && profileStatus === "expired"
    ? "free"
    : profilePlan === "self_host"
      ? "free"
      : profilePlan;
  const activePlanName = activePlan
    ? tCommon(`plans.${billingPlanMessageKey(activePlan)}`)
    : null;
  const activePlanColor = activePlan === "pro"
    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
    : activePlan === "scale"
      ? "bg-blue-500/10 text-blue-700 dark:text-blue-400"
      : "bg-red-500/10 text-red-700 dark:text-red-400";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("user.accountProfile")}
          data-tour="account-settings-link"
          data-testid="profile-menu-trigger"
          className={cn("flex shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", sidebar ? "size-8" : "size-10")}
        >
          <Avatar className={sidebar ? "size-7" : "size-8"}>
            {user.image && <AvatarImage src={user.image} alt="" />}
            <AvatarFallback className="bg-gradient-to-br from-brand to-amber-400 text-xs font-semibold text-white">
              {initials(user.name, user.email)}
            </AvatarFallback>
          </Avatar>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={sidebar ? "start" : "end"} side={sidebar ? "top" : "bottom"} className="w-56">
        <div className="px-2 py-1.5">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-medium">{user.name || t("user.creator")}</p>
            {activePlanName && (
              <span
                aria-label={t("user.activePlan", { name: activePlanName })}
                title={t("user.activePlan", { name: activePlanName })}
                className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold", activePlanColor)}
              >
                <BadgeCheck className="size-3" aria-hidden />
                {activePlanName}
              </span>
            )}
          </div>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings/account">
            <UserRound />
            {t("user.accountProfile")}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" disabled={signingOut} onSelect={() => void handleSignOut()}>
          <LogOut />
          {signingOut ? t("user.signingOut") : t("user.signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function useSignOutAction(userId: string) {
  const t = useTranslations("shell");
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      try {
        const response = await fetch("/api/presence", { method: "DELETE", keepalive: true });
        if (!response.ok) console.error("Could not stop user presence", response.status);
      } catch (error) {
        console.error("Could not stop user presence", error);
      }
      await signOut();
      try {
        window.localStorage.removeItem(`supoclip:live-launch-shown:v1:${userId}`);
      } catch {
        // A new login will still show the notice if browser storage is unavailable.
      }
      resetAnalytics();
      window.location.assign("/sign-in");
    } catch {
      toast.error(t("user.signOutError"));
      setSigningOut(false);
    }
  };

  return { handleSignOut, signingOut };
}

type PaletteEntry = { id: string; label: string; hint?: string; href: string; icon: typeof Film; generation?: GenerationSummary };

// "New series" and friends open the create screen with that workflow picked.
const WORKFLOW_SHORTCUTS = [
  { id: "series", icon: ListOrdered },
  { id: "topic", icon: Target },
  { id: "recap", icon: ListChecks },
  { id: "trailer", icon: Play },
] as const;

function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("shell");
  const tHome = useTranslations("home");
  const locale = useLocale();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [generations, setGenerations] = useState<GenerationSummary[]>([]);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    void fetchGenerations().then(setGenerations).catch(() => {});
  }, [open]);

  const socialAccess = useSocialAccess(open);
  const flags = useFeatureFlags(open);
  const workflowsInfo = useWorkflowsInfo(open);
  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const offered = availableWorkflows(workflowsInfo);
    const actions: PaletteEntry[] = [
      { id: "new", label: t("nav.newGeneration"), hint: t("palette.newHint"), href: "/create", icon: Plus },
      ...WORKFLOW_SHORTCUTS.filter((shortcut) => offered.has(shortcut.id)).map((shortcut) => ({
        id: `new-${shortcut.id}`, label: tHome(`palette.${shortcut.id}`), href: `/create?workflow=${shortcut.id}`, icon: shortcut.icon,
      })),
      { id: "library", label: t("palette.library"), href: "/library", icon: Film },
      { id: "editor", label: t("nav.editor"), hint: t("palette.editorHint"), href: "/editor", icon: Scissors },
      { id: "live", label: t("nav.live"), hint: t("palette.liveHint"), href: "/live", icon: Radio },
      ...(isFeatureOn(flags, "gaming") ? [{ id: "gaming", label: t("nav.gaming"), hint: t("palette.gamingHint"), href: "/gaming", icon: Gamepad2 }] : []),
      ...(socialAccess === true ? [{ id: "social", label: t("palette.social"), hint: t("palette.socialHint"), href: "/settings/social", icon: Share2 },
      { id: "analytics", label: t("nav.analytics"), hint: t("palette.analyticsHint"), href: "/analytics", icon: ChartColumn }] : []),
      { id: "keys", label: t("nav.agents"), hint: t("palette.agentsHint"), href: "/settings/api-keys", icon: Bot },
      { id: "settings", label: t("nav.settings"), href: "/settings", icon: Settings },
    ].filter((entry) => !q || entry.label.toLowerCase().includes(q));
    const matches = generations
      .filter((generation) => !q || generation.source_title.toLowerCase().includes(q))
      .slice(0, 8)
      .map((generation) => ({
        id: generation.id, label: generation.source_title, hint: timeAgo(generation.created_at, locale),
        href: `/tasks/${generation.id}`, icon: Film, generation,
      }));
    return [...actions, ...matches];
  }, [generations, query, socialAccess, flags, workflowsInfo, t, tHome, locale]);

  const go = useCallback((entry: PaletteEntry | undefined) => {
    if (!entry) return;
    onOpenChange(false);
    router.push(entry.href);
  }, [onOpenChange, router]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="top-[18%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">{t("search.dialog")}</DialogTitle>
        <div className="flex items-center gap-3 border-b px-4">
          <Search className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0); }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") { event.preventDefault(); setActive((i) => Math.min(entries.length - 1, i + 1)); }
              if (event.key === "ArrowUp") { event.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
              if (event.key === "Enter") { event.preventDefault(); go(entries[active]); }
            }}
            placeholder={t("search.placeholder")}
            aria-label={t("search.inputLabel")}
            className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <Kbd>esc</Kbd>
        </div>
        <div ref={listRef} className="max-h-80 overflow-y-auto p-1.5" role="listbox">
          {entries.length === 0 && <p className="px-3 py-8 text-center text-sm text-muted-foreground">{t("search.empty", { query })}</p>}
          {entries.map((entry, index) => (
            <button
              key={entry.id}
              type="button"
              role="option"
              aria-selected={index === active}
              data-index={index}
              onMouseMove={() => setActive(index)}
              onClick={() => go(entry)}
              className={cn("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm", index === active && "bg-accent")}
            >
              <entry.icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              {entry.generation ? <StatusBadge status={entry.generation.status} /> : null}
              {entry.hint && <span className="shrink-0 text-xs text-muted-foreground">{entry.hint}</span>}
              {index === active && <CornerDownLeft className="size-3.5 text-muted-foreground" />}
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
