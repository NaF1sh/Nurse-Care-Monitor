import { useUiText } from "@/lib/i18n";
import { Link, useNavigate, useLocation } from "@tanstack/react-router";
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Cpu,
  ExternalLink,
  Gauge,
  HeartHandshake,
  History,
  LayoutDashboard,
  LogOut,
  Maximize2,
  Menu,
  Moon,
  Minimize2,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  MessageCircle,
  Plug,
  Search,
  Settings,
  Sparkles,
  Sun,
  UserCheck,
  Users,
  Watch,
  X,
} from "lucide-react";
import { useState, useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { BrandLoading } from "@/components/SplashScreen";
import { WeCareLogo } from "@/components/brand";
import { useStore, type StressLevel, WARDS } from "@/lib/store";
import { LanguageToggle, useT, type StringKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import "./wecare-overview.css";
import { LiveAlertToasts, SoundToggle } from "@/components/live-alerts";

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  badge?: string | number | undefined;
  highlight?: boolean;
}

interface NavSection {
  title: string;
  collapsible?: boolean;
  items: NavItem[];
}

export function AppShell({ title, children }: { title: string; children: ReactNode }) {
  const ui = useUiText();
  const { user, loading, logout, isDemoMode, org, setActiveHospital, activeWard, setActiveWard, notifications, supportRequests } = useStore();
  const usableWorkspaces = org.memberships.filter((m) => m.hospital_status === "active");
  const activeWorkspace = usableWorkspaces.find((m) => m.hospital_id === org.activeHospitalId);
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();

  // Collapsible & Resizable Sidebar state
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("wecare-sidebar-collapsed") === "true";
    }
    return false;
  });
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("wecare-sidebar-width");
      return saved ? parseInt(saved, 10) : 230;
    }
    return 230;
  });

  const [isResizing, setIsResizing] = useState(false);
  // Read after mount so the server and first client render match.
  const [advancedOpen, setAdvancedOpen] = useState(false);
  useEffect(() => { if (localStorage.getItem("wecare-advanced-open") === "true") setAdvancedOpen(true); }, []);
  // Night shift: a dark, low-glare theme, remembered on this device.
  const [night, setNight] = useState(false);
  useEffect(() => { if (localStorage.getItem("nursecare-night") === "true") setNight(true); }, []);
  const toggleNight = () => setNight((v) => { localStorage.setItem("nursecare-night", String(!v)); return !v; });
  const toggleAdvanced = () => setAdvancedOpen((v) => { localStorage.setItem("wecare-advanced-open", String(!v)); return !v; });
  const sidebarRef = useRef<HTMLElement>(null);

  const toggleCollapse = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        localStorage.setItem("wecare-sidebar-collapsed", String(next));
      }
      return next;
    });
  };

  const toggleWideMode = () => {
    if (isCollapsed) {
      setIsCollapsed(false);
      setSidebarWidth(260);
      localStorage.setItem("wecare-sidebar-collapsed", "false");
      localStorage.setItem("wecare-sidebar-width", "260");
    } else if (sidebarWidth >= 260) {
      setSidebarWidth(224);
      localStorage.setItem("wecare-sidebar-width", "224");
    } else {
      setSidebarWidth(280);
      localStorage.setItem("wecare-sidebar-width", "280");
    }
  };

  // Drag-to-resize sidebar logic
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing) return;
      const newWidth = Math.min(Math.max(e.clientX, 190), 380);
      setSidebarWidth(newWidth);
      if (typeof window !== "undefined") {
        localStorage.setItem("wecare-sidebar-width", String(newWidth));
      }
      if (isCollapsed && newWidth > 140) {
        setIsCollapsed(false);
        localStorage.setItem("wecare-sidebar-collapsed", "false");
      }
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    if (isResizing) {
      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    } else {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizing, isCollapsed]);

  const unreadNotifs = notifications.filter((n) => n.status !== "acknowledged" && n.status !== "completed").length;
  const pendingSupport = supportRequests.filter((s) => s.status === "pending").length;

  const currentPath = location.pathname;

  const sections: NavSection[] = [
    {
      title: "MAIN",
      items: [
        { to: "/request", label: "Request a nurse", icon: HeartHandshake },
        { to: "/", label: "Ward now", icon: Activity },
      { to: "/feed", label: "Live feed", icon: Radio },
      { to: "/bands", label: "Live bands", icon: Watch },
      { to: "/ask", label: "Ask NurseCare", icon: MessageCircle },
      { to: "/mcp", label: "MCP Playground", icon: Plug },
        { to: "/notifications", label: "Messages", icon: Bell, badge: unreadNotifs > 0 ? unreadNotifs : undefined },
        { to: "/reports", label: "Reports", icon: ClipboardList },
        { to: "/nurses", label: "Nurses", icon: Users },
        { to: "/how-it-works", label: "How it works", icon: Sparkles },
        { to: "/settings", label: "Settings", icon: Settings },
      ],
    },
    {
      title: "ADVANCED",
      collapsible: true,
      items: [
        { to: "/dashboard", label: "Monitoring overview", icon: LayoutDashboard },
        { to: "/predictions", label: "AI predictions", icon: Sparkles },
        { to: "/simulation", label: "Live simulation", icon: Gauge, badge: "DEMO" },
        { to: "/support", label: "Support requests", icon: HeartHandshake, badge: pendingSupport > 0 ? pendingSupport : undefined, highlight: pendingSupport > 0 },
        { to: "/actions", label: "Manual actions", icon: ClipboardList },
        { to: "/wards", label: "Wards", icon: Building2 },
        { to: "/staff", label: "Staff directory", icon: UserCheck },
        { to: "/analytics", label: "Analytics", icon: BarChart3 },
        { to: "/activity", label: "Activity history", icon: History },
        { to: "/ai-devices", label: "AI & devices", icon: Cpu },
        { to: "/landing", label: "Public showcase", icon: ExternalLink },
      ],
    },
  ];
  const inAdvanced = sections[1]!.items.some((i) => currentPath === i.to || currentPath.startsWith(i.to + "/"));

  return (
    <div className={cn("wc-shell flex min-h-screen bg-[var(--lg-page)] text-[var(--lg-ink)] font-sans antialiased selection:bg-[var(--lg-tealbg2)] selection:text-[var(--lg-ink)]", night && "night")}>
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-[var(--lg-ink)]/40 backdrop-blur-xs md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Slim, Light-Colored Sidebar (~220-240px, subtle borders, Attio/Linear quiet aesthetic) */}
      <aside
        ref={sidebarRef}
        className={cn(
          "wc-shell-nav fixed inset-y-0 left-0 z-50 flex flex-col bg-[var(--lg-surface)] border-r border-[var(--lg-line)] text-[var(--lg-ink)] md:relative md:translate-x-0 md:shrink-0 group",
          isResizing ? "" : "transition-[width] duration-200 ease-out",
          mobileOpen ? "translate-x-0 w-[230px]" : "-translate-x-full md:translate-x-0",
          isCollapsed ? "md:w-[64px]" : ""
        )}
      >
        {/* Inline width spacer on desktop when expanded */}
        <div
          style={{ width: isCollapsed ? 64 : sidebarWidth }}
          className="hidden md:block transition-none"
        />

        <div className="flex flex-col h-full w-full overflow-hidden">
          {/* Brand Header */}
          <div
            className={cn(
              "flex items-center pt-5 pb-4 border-b border-[var(--lg-line2)]",
              isCollapsed ? "justify-center px-2" : "justify-between px-3.5"
            )}
          >
            <Link to="/" className="flex items-center min-w-0" title={ui("NurseCare Monitor")}>
              <WeCareLogo size={isCollapsed ? "sm" : "md"} variant="pine" compact={isCollapsed} withSubtitle={!isCollapsed} />
            </Link>

            {!isCollapsed && (
              <div className="flex items-center gap-0.5">
                <button
                  onClick={toggleWideMode}
                  title={sidebarWidth >= 260 ? "Reset sidebar width" : "Widen sidebar"}
                  className="rounded-md p-1 text-[var(--lg-muted)] hover:bg-[var(--lg-tealbg)] hover:text-[var(--lg-ink)] transition-colors"
                >
                  {sidebarWidth >= 260 ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                </button>
                <button
                  onClick={toggleCollapse}
                  title={ui("Collapse sidebar")}
                  className="rounded-md p-1 text-[var(--lg-muted)] hover:bg-[var(--lg-tealbg)] hover:text-[var(--lg-ink)] transition-colors"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Mobile close */}
            <button
              aria-label={ui("Close navigation")}
              onClick={() => setMobileOpen(false)}
              className="rounded-md p-1 text-[var(--lg-muted)] hover:bg-[var(--lg-tealbg)] hover:text-[var(--lg-ink)] md:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Quick Expand Button when Collapsed */}
          {isCollapsed && (
            <div className="px-2 my-2 hidden md:flex justify-center">
              <button
                onClick={toggleCollapse}
                title={ui("Expand sidebar")}
                className="grid h-7 w-7 place-items-center rounded-md bg-[var(--lg-tealbg)] text-[var(--lg-teal)] hover:bg-[var(--lg-tealbg)] transition-colors"
              >
                <PanelLeftOpen className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Navigation Sections */}
          <div className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
            {sections.map((sec) => (
              <div key={sec.title}>
                {!isCollapsed ? (
                  sec.collapsible ? (
                    <button type="button" onClick={toggleAdvanced} aria-expanded={advancedOpen || inAdvanced} className="flex w-full items-center justify-between px-2.5 pb-1 text-[10px] font-bold tracking-wider text-[var(--lg-faint)] uppercase hover:text-[var(--lg-teal)]">
                      <span>{ui(sec.title)}</span>
                      <ChevronRight className={cn("h-3 w-3 transition-transform", (advancedOpen || inAdvanced) && "rotate-90")} />
                    </button>
                  ) : (
                  <div className="px-2.5 pb-1 text-[10px] font-bold tracking-wider text-[var(--lg-faint)] uppercase truncate">
                    {ui(sec.title)}
                  </div>
                  )
                ) : (
                  <div className="my-1.5 mx-auto w-4 border-t border-[var(--lg-line)]" />
                )}
                {(!sec.collapsible || advancedOpen || inAdvanced || isCollapsed) && <nav className="space-y-0.5">
                  {sec.items.map((item) => {
                    const Icon = item.icon;
                    const isActive =
                      item.to === "/"
                        ? currentPath === "/" || currentPath === "/capacity"
                        : currentPath === item.to || currentPath.startsWith(item.to + "/");

                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        title={isCollapsed ? ui(item.label) : undefined}
                        onClick={() => setMobileOpen(false)}
                        className={cn(
                          "group relative flex items-center rounded-lg text-xs font-medium transition-colors",
                          isCollapsed
                            ? "justify-center p-2"
                            : "justify-between px-2.5 py-1.5",
                          isActive
                            ? "bg-[var(--lg-tealbg)] text-[var(--lg-teal)] font-semibold"
                            : "text-[var(--lg-body)] hover:bg-[var(--lg-surface2)] hover:text-[var(--lg-ink)]"
                        )}
                      >
                        <div className={cn("flex items-center gap-2.5 min-w-0", isCollapsed ? "justify-center" : "")}>
                          <Icon
                            className={cn(
                              "h-4 w-4 shrink-0 transition-colors",
                              isActive ? "text-[var(--lg-teal)]" : "text-[var(--lg-faint)] group-hover:text-[var(--lg-teal)]"
                            )}
                          />
                          {!isCollapsed && <span className="truncate">{ui(item.label)}</span>}
                        </div>
                        {!isCollapsed && item.badge !== undefined && (
                          <span
                            className={cn(
                              "ml-1.5 rounded-full px-1.5 py-0.2 text-[9px] font-bold tabular-nums",
                              item.highlight
                                ? "bg-[var(--lg-bad)] text-[var(--lg-on)]"
                                : isActive
                                ? "bg-[var(--lg-tealbg2)] text-[var(--lg-teal)]"
                                : "bg-[var(--lg-tealbg)] text-[var(--lg-muted)]"
                            )}
                          >
                            {item.badge}
                          </span>
                        )}
                        {isCollapsed && item.highlight && (
                          <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-[var(--lg-bad)] ring-2 ring-white" />
                        )}
                      </Link>
                    );
                  })}
                </nav>}
              </div>
            ))}
          </div>

          {/* Quiet Human-in-the-Loop Philosophy footer indicator */}
          {!isCollapsed ? (
            <div className="mx-3 my-2 flex items-center gap-2 rounded-lg bg-[var(--lg-page)] px-2.5 py-1.5 text-xs border border-[var(--lg-line)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--lg-teal)] shrink-0" />
              <div className="leading-tight min-w-0">
                <span className="block text-[11px] font-semibold text-[var(--lg-ink)] truncate">{ui("Human-led care")}</span>
                <span className="block text-[10px] text-[var(--lg-muted)] truncate">{ui("AI estimates, human judgment")}</span>
              </div>
            </div>
          ) : (
            <div className="my-2 flex justify-center" title={ui("Human-led care: AI estimates, human judgment")}>
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--lg-teal)]" />
            </div>
          )}

          {/* Supervisor Profile Card */}
          <div className="border-t border-[var(--lg-line)] p-2.5 bg-[var(--lg-surface)]">
            <div className={cn("flex items-center", isCollapsed ? "justify-center flex-col gap-1.5" : "justify-between gap-2")}>
              <div className="flex items-center gap-2 min-w-0">
                <div className="grid h-7 w-7 place-items-center rounded-full bg-[var(--lg-tealbg)] text-[11px] font-bold text-[var(--lg-teal)] shrink-0">
                  {user?.full_name ? user.full_name.charAt(0).toUpperCase() : "S"}
                </div>
                {!isCollapsed && (
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[var(--lg-ink)]">
                      {user?.full_name || "Dr. Anika Rahman"}
                    </p>
                    <span className="text-[10px] text-[var(--lg-muted)] block truncate">{ui(" Clinical Supervisor ")}</span>
                  </div>
                )}
              </div>
              <button
                onClick={async () => {
                  await logout();
                  navigate({ to: "/landing" });
                }}
                title={ui("Sign out")}
                className="rounded-md p-1 text-[var(--lg-muted)] transition-colors hover:bg-[var(--lg-tealbg)] hover:text-[var(--lg-bad)]"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Desktop Drag Handle */}
        {!isCollapsed && (
          <div
            onMouseDown={() => setIsResizing(true)}
            title={ui("Drag to resize sidebar width")}
            className="hidden md:block absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-[var(--lg-teal)]/40 transition-colors"
          />
        )}
      </aside>

      {/* Main Workspace Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal, unified top navigation */}
        <header className="wc-shell-header sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[var(--lg-line)] bg-[var(--lg-surface)] px-4 md:px-6">
          {/* Left: Mobile trigger, Sidebar Toggle & Breadcrumb */}
          <div className="flex items-center gap-3">
            <button
              aria-label={ui("Open navigation")}
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-1.5 text-[var(--lg-muted)] hover:bg-[var(--lg-tealbg)] md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <button
              onClick={toggleCollapse}
              title={isCollapsed ? ui("Expand sidebar") : ui("Collapse sidebar")}
              className="hidden md:inline-flex items-center gap-1.5 rounded-md border border-[var(--lg-line)] bg-[var(--lg-surface)] px-2 py-1 text-xs font-medium text-[var(--lg-muted)] hover:text-[var(--lg-ink)] hover:border-[var(--lg-teal)] transition-colors"
            >
              <PanelLeft className="h-3.5 w-3.5 text-[var(--lg-teal)]" />
              <span className="text-[11px]">
                {isCollapsed ? "Expand" : "Collapse"}
              </span>
            </button>

            <span className="md:hidden"><WeCareLogo compact /></span>
            <div className="flex items-center gap-1.5 text-xs text-[var(--lg-muted)]">
              <span className="brand-breadcrumb">{ui("NurseCare Monitor")}</span>
              <span className="text-[var(--lg-faint)]">/</span>
              <strong className="text-[var(--lg-ink)] font-semibold">{ui(title)}</strong>
            </div>
          </div>

          {/* Center: Ward Selector */}
          <div className="hidden sm:flex items-center gap-1.5 rounded-md border border-[var(--lg-line)] bg-[var(--lg-surface)] px-2.5 py-1 text-xs text-[var(--lg-muted)]">
            <Building2 className="h-3.5 w-3.5 text-[var(--lg-teal)]" />
            <span className="text-[var(--lg-muted)]">{ui("Ward:")}</span>
            <select
              value={activeWard}
              onChange={(e) => setActiveWard(e.target.value)}
              className="bg-transparent font-medium text-[var(--lg-ink)] outline-hidden cursor-pointer text-xs"
            >
              <option value="all">{ui("All Wards")}</option>
              {WARDS.map((w) => (
                <option key={w} value={w}>
                  {w}{ui(" Ward ")}</option>
              ))}
            </select>
          </div>

          {/* Right: Notification, Language, Supervisor indicator */}
          <div className="flex items-center gap-2">
            <Link
              to="/notifications"
              className="relative rounded-md border border-[var(--lg-line)] p-1.5 text-[var(--lg-muted)] hover:bg-[var(--lg-tealbg)] hover:text-[var(--lg-ink)] transition-colors"
              title={ui("Notifications")}
            >
              <Bell className="h-3.5 w-3.5" />
              {unreadNotifs > 0 && (
                <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--lg-bad)] text-[8px] font-bold text-[var(--lg-on)]">
                  {unreadNotifs}
                </span>
              )}
            </Link>

            <SoundToggle />
            <button type="button" onClick={toggleNight} aria-pressed={night} title={night ? "Switch to day theme" : "Night shift: dark, low-glare theme"} className="flex h-8 items-center gap-1.5 rounded-lg border border-[var(--lg-line)] px-2.5 text-xs font-medium text-[var(--lg-teal)] hover:bg-[var(--lg-tealbg)]">
              {night ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{night ? "Day" : "Night shift"}</span>
            </button>
            <LanguageToggle />

            <div className="hidden md:flex items-center gap-2 pl-2 border-l border-[var(--lg-line)]">
              <span className="h-2 w-2 rounded-full bg-[var(--lg-teal)]" />
              {!isDemoMode && usableWorkspaces.length > 1 ? (
                <select
                  aria-label={ui("Hospital workspace")}
                  className="text-xs font-medium text-[var(--lg-ink)] bg-transparent border border-[var(--lg-line)] rounded-md px-1 py-0.5"
                  value={org.activeHospitalId ?? ""}
                  onChange={(e) => setActiveHospital(e.target.value)}
                >
                  {usableWorkspaces.map((m) => (
                    <option key={m.hospital_id} value={m.hospital_id}>{m.hospital_name}</option>
                  ))}
                </select>
              ) : (
                <span className="text-xs font-medium text-[var(--lg-ink)]">
                  {isDemoMode ? "Demo workspace" : activeWorkspace ? activeWorkspace.hospital_name : "Supervisor workspace"}
                </span>
              )}
            </div>
          </div>
        </header>

        {/* Main Workspace Content */}
        <main className="wc-shell-main flex-1 p-4 md:p-6 lg:p-8 max-w-[1600px] w-full mx-auto">
          {loading && <BrandLoading />}
          {!loading && !isDemoMode && (org.status === "onboarding" || org.status === "error") ? (
            <WorkspaceGate status={org.status} emailVerified={org.emailVerified} hasSuspended={org.memberships.length > 0} />
          ) : (
            children
          )}
        </main>
        <LiveAlertToasts demo={isDemoMode} />
      </div>
    </div>
  );
}

/** Signed-in accounts without an active hospital workspace see no operational data (and no fictional data). */
function WorkspaceGate({ status, emailVerified, hasSuspended }: { status: "onboarding" | "error"; emailVerified: boolean; hasSuspended: boolean }) {
  const message =
    status === "error"
      ? "Your hospital workspace could not be loaded. Please try again shortly."
      : hasSuspended
        ? "Your hospital workspace is currently unavailable (suspended or pending). Contact your hospital administrator."
        : emailVerified
          ? "Your account is not yet a member of a hospital. Ask your hospital administrator for an invitation, or submit a hospital registration request."
          : "Verify your email address, then ask your hospital administrator for an invitation.";
  return (
    <div role="status" className="rounded-2xl border border-[var(--lg-line)] bg-[var(--lg-surface)] p-12 text-center">
      <p className="text-sm font-bold text-[var(--lg-ink)]">{status === "error" ? "Workspace unavailable" : "Workspace setup required"}</p>
      <p className="mt-2 text-sm text-[var(--lg-muted)]">{message}</p>
    </div>
  );
}

const STATUS_CONFIG: Record<
  StressLevel,
  { label: string; labelKey: StringKey; bgCls: string; textCls: string; dotCls: string }
> = {
  normal: {
    label: "Normal",
    labelKey: "stress.normal",
    bgCls: "bg-[var(--lg-tealbg)]",
    textCls: "text-[var(--lg-teal)]",
    dotCls: "bg-[var(--lg-teal)]",
  },
  moderate: {
    label: "Moderate",
    labelKey: "stress.moderate",
    bgCls: "bg-[var(--lg-warnbg)]",
    textCls: "text-[var(--lg-warnt)]",
    dotCls: "bg-[var(--lg-warnt)]",
  },
  high: {
    label: "Elevated",
    labelKey: "stress.high",
    bgCls: "bg-[var(--lg-badbg)]",
    textCls: "text-[var(--lg-bad)]",
    dotCls: "bg-[var(--lg-bad)]",
  },
  unknown: {
    label: "Unknown",
    labelKey: "stress.unknown",
    bgCls: "bg-[var(--lg-tealbg)]",
    textCls: "text-[var(--lg-muted)]",
    dotCls: "bg-[var(--lg-muted)]",
  },
};

export function StressBadge({ level, stale }: { level?: StressLevel | undefined; stale?: boolean }) {
  const ui = useUiText();
  const t = useT();
  if (!level) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--lg-tealbg)] px-2 py-0.5 text-xs font-medium text-[var(--lg-muted)]">
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--lg-muted)]" />
        {t("stress.none") || ui("Unknown")}
      </span>
    );
  }

  const s = STATUS_CONFIG[level] || STATUS_CONFIG.unknown;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium tracking-tight whitespace-nowrap",
        s.bgCls,
        s.textCls
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", s.dotCls)} />
      <span>{t(s.labelKey) || ui(s.label)}</span>
      {stale && (
        <span className="ml-0.5 rounded-sm border border-dashed border-current/30 px-1 py-0 text-[9px] uppercase opacity-75">
          {t("stress.stale") || "stale"}
        </span>
      )}
    </span>
  );
}
