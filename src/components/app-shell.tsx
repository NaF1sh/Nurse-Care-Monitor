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
  Minimize2,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sparkles,
  UserCheck,
  Users,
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

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  badge?: string | number;
  highlight?: boolean;
}

interface NavSection {
  title: string;
  collapsible?: boolean;
  items: NavItem[];
}

export function AppShell({ title, children }: { title: string; children: ReactNode }) {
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
    <div className="wc-shell flex min-h-screen bg-[#F4F8F8] text-[#08242d] font-sans antialiased selection:bg-[#ccece7] selection:text-[#08242d]">
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#08242d]/40 backdrop-blur-xs md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Slim, Light-Colored Sidebar (~220-240px, subtle borders, Attio/Linear quiet aesthetic) */}
      <aside
        ref={sidebarRef}
        className={cn(
          "wc-shell-nav fixed inset-y-0 left-0 z-50 flex flex-col bg-[#FFFFFF] border-r border-[#E1E6E1] text-[#08242d] md:relative md:translate-x-0 md:shrink-0 group",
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
              "flex items-center pt-5 pb-4 border-b border-[#F0F3F0]",
              isCollapsed ? "justify-center px-2" : "justify-between px-3.5"
            )}
          >
            <Link to="/" className="flex items-center min-w-0" title="NurseCare Monitor">
              <WeCareLogo size={isCollapsed ? "sm" : "md"} variant="pine" compact={isCollapsed} withSubtitle={!isCollapsed} />
            </Link>

            {!isCollapsed && (
              <div className="flex items-center gap-0.5">
                <button
                  onClick={toggleWideMode}
                  title={sidebarWidth >= 260 ? "Reset sidebar width" : "Widen sidebar"}
                  className="rounded-md p-1 text-[#64766E] hover:bg-[#edf5f4] hover:text-[#08242d] transition-colors"
                >
                  {sidebarWidth >= 260 ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                </button>
                <button
                  onClick={toggleCollapse}
                  title="Collapse sidebar"
                  className="rounded-md p-1 text-[#64766E] hover:bg-[#edf5f4] hover:text-[#08242d] transition-colors"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Mobile close */}
            <button
              aria-label="Close navigation"
              onClick={() => setMobileOpen(false)}
              className="rounded-md p-1 text-[#64766E] hover:bg-[#edf5f4] hover:text-[#08242d] md:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Quick Expand Button when Collapsed */}
          {isCollapsed && (
            <div className="px-2 my-2 hidden md:flex justify-center">
              <button
                onClick={toggleCollapse}
                title="Expand sidebar"
                className="grid h-7 w-7 place-items-center rounded-md bg-[#edf5f4] text-[#005859] hover:bg-[#e4f2f0] transition-colors"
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
                    <button type="button" onClick={toggleAdvanced} aria-expanded={advancedOpen || inAdvanced} className="flex w-full items-center justify-between px-2.5 pb-1 text-[10px] font-bold tracking-wider text-[#8A9A92] uppercase hover:text-[#005859]">
                      <span>{sec.title}</span>
                      <ChevronRight className={cn("h-3 w-3 transition-transform", (advancedOpen || inAdvanced) && "rotate-90")} />
                    </button>
                  ) : (
                  <div className="px-2.5 pb-1 text-[10px] font-bold tracking-wider text-[#8A9A92] uppercase truncate">
                    {sec.title}
                  </div>
                  )
                ) : (
                  <div className="my-1.5 mx-auto w-4 border-t border-[#E1E6E1]" />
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
                        title={isCollapsed ? item.label : undefined}
                        onClick={() => setMobileOpen(false)}
                        className={cn(
                          "group relative flex items-center rounded-lg text-xs font-medium transition-colors",
                          isCollapsed
                            ? "justify-center p-2"
                            : "justify-between px-2.5 py-1.5",
                          isActive
                            ? "bg-[#edf5f4] text-[#005859] font-semibold"
                            : "text-[#4A5D54] hover:bg-[#F5F7F5] hover:text-[#08242d]"
                        )}
                      >
                        <div className={cn("flex items-center gap-2.5 min-w-0", isCollapsed ? "justify-center" : "")}>
                          <Icon
                            className={cn(
                              "h-4 w-4 shrink-0 transition-colors",
                              isActive ? "text-[#005859]" : "text-[#75887E] group-hover:text-[#005859]"
                            )}
                          />
                          {!isCollapsed && <span className="truncate">{item.label}</span>}
                        </div>
                        {!isCollapsed && item.badge !== undefined && (
                          <span
                            className={cn(
                              "ml-1.5 rounded-full px-1.5 py-0.2 text-[9px] font-bold tabular-nums",
                              item.highlight
                                ? "bg-[#C24152] text-white"
                                : isActive
                                ? "bg-[#ccece7] text-[#005859]"
                                : "bg-[#edf5f4] text-[#64766E]"
                            )}
                          >
                            {item.badge}
                          </span>
                        )}
                        {isCollapsed && item.highlight && (
                          <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-[#C24152] ring-2 ring-white" />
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
            <div className="mx-3 my-2 flex items-center gap-2 rounded-lg bg-[#F4F8F8] px-2.5 py-1.5 text-xs border border-[#E1E6E1]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#005859] shrink-0" />
              <div className="leading-tight min-w-0">
                <span className="block text-[11px] font-semibold text-[#08242d] truncate">Human-led care</span>
                <span className="block text-[10px] text-[#64766E] truncate">AI estimates, human judgment</span>
              </div>
            </div>
          ) : (
            <div className="my-2 flex justify-center" title="Human-led care: AI estimates, human judgment">
              <span className="h-1.5 w-1.5 rounded-full bg-[#005859]" />
            </div>
          )}

          {/* Supervisor Profile Card */}
          <div className="border-t border-[#E1E6E1] p-2.5 bg-[#FFFFFF]">
            <div className={cn("flex items-center", isCollapsed ? "justify-center flex-col gap-1.5" : "justify-between gap-2")}>
              <div className="flex items-center gap-2 min-w-0">
                <div className="grid h-7 w-7 place-items-center rounded-full bg-[#e4f2f0] text-[11px] font-bold text-[#005859] shrink-0">
                  {user?.full_name ? user.full_name[0].toUpperCase() : "S"}
                </div>
                {!isCollapsed && (
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[#08242d]">
                      {user?.full_name || "Dr. Anika Rahman"}
                    </p>
                    <span className="text-[10px] text-[#64766E] block truncate">
                      Clinical Supervisor
                    </span>
                  </div>
                )}
              </div>
              <button
                onClick={async () => {
                  await logout();
                  navigate({ to: "/landing" });
                }}
                title="Sign out"
                className="rounded-md p-1 text-[#64766E] transition-colors hover:bg-[#edf5f4] hover:text-[#C24152]"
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
            title="Drag to resize sidebar width"
            className="hidden md:block absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-[#005859]/40 transition-colors"
          />
        )}
      </aside>

      {/* Main Workspace Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal, unified top navigation */}
        <header className="wc-shell-header sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[#E1E6E1] bg-[#FFFFFF] px-4 md:px-6">
          {/* Left: Mobile trigger, Sidebar Toggle & Breadcrumb */}
          <div className="flex items-center gap-3">
            <button
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-1.5 text-[#64766E] hover:bg-[#edf5f4] md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <button
              onClick={toggleCollapse}
              title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="hidden md:inline-flex items-center gap-1.5 rounded-md border border-[#E1E6E1] bg-[#FFFFFF] px-2 py-1 text-xs font-medium text-[#64766E] hover:text-[#08242d] hover:border-[#005859] transition-colors"
            >
              <PanelLeft className="h-3.5 w-3.5 text-[#005859]" />
              <span className="text-[11px]">
                {isCollapsed ? "Expand" : "Collapse"}
              </span>
            </button>

            <span className="md:hidden"><WeCareLogo compact /></span>
            <div className="flex items-center gap-1.5 text-xs text-[#64766E]">
              <span className="brand-breadcrumb">NurseCare Monitor</span>
              <span className="text-[#A5B2AC]">/</span>
              <strong className="text-[#08242d] font-semibold">{title}</strong>
            </div>
          </div>

          {/* Center: Ward Selector */}
          <div className="hidden sm:flex items-center gap-1.5 rounded-md border border-[#E1E6E1] bg-[#FFFFFF] px-2.5 py-1 text-xs text-[#64766E]">
            <Building2 className="h-3.5 w-3.5 text-[#005859]" />
            <span className="text-[#64766E]">Ward:</span>
            <select
              value={activeWard}
              onChange={(e) => setActiveWard(e.target.value)}
              className="bg-transparent font-medium text-[#08242d] outline-hidden cursor-pointer text-xs"
            >
              <option value="all">All Wards</option>
              {WARDS.map((w) => (
                <option key={w} value={w}>
                  {w} Ward
                </option>
              ))}
            </select>
          </div>

          {/* Right: Notification, Language, Supervisor indicator */}
          <div className="flex items-center gap-2">
            <Link
              to="/notifications"
              className="relative rounded-md border border-[#E1E6E1] p-1.5 text-[#64766E] hover:bg-[#edf5f4] hover:text-[#08242d] transition-colors"
              title="Notifications"
            >
              <Bell className="h-3.5 w-3.5" />
              {unreadNotifs > 0 && (
                <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#C24152] text-[8px] font-bold text-white">
                  {unreadNotifs}
                </span>
              )}
            </Link>

            <LanguageToggle />

            <div className="hidden md:flex items-center gap-2 pl-2 border-l border-[#E1E6E1]">
              <span className="h-2 w-2 rounded-full bg-[#005859]" />
              {!isDemoMode && usableWorkspaces.length > 1 ? (
                <select
                  aria-label="Hospital workspace"
                  className="text-xs font-medium text-[#08242d] bg-transparent border border-[#E1E6E1] rounded-md px-1 py-0.5"
                  value={org.activeHospitalId ?? ""}
                  onChange={(e) => setActiveHospital(e.target.value)}
                >
                  {usableWorkspaces.map((m) => (
                    <option key={m.hospital_id} value={m.hospital_id}>{m.hospital_name}</option>
                  ))}
                </select>
              ) : (
                <span className="text-xs font-medium text-[#08242d]">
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
    <div role="status" className="rounded-2xl border border-[#E2E7EF] bg-white p-12 text-center">
      <p className="text-sm font-bold text-[#08242d]">{status === "error" ? "Workspace unavailable" : "Workspace setup required"}</p>
      <p className="mt-2 text-sm text-[#64748B]">{message}</p>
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
    bgCls: "bg-[#e4f2f0]",
    textCls: "text-[#005859]",
    dotCls: "bg-[#005859]",
  },
  moderate: {
    label: "Moderate",
    labelKey: "stress.moderate",
    bgCls: "bg-[#FFF3DD]",
    textCls: "text-[#B7791F]",
    dotCls: "bg-[#B7791F]",
  },
  high: {
    label: "Elevated",
    labelKey: "stress.high",
    bgCls: "bg-[#FDE8EA]",
    textCls: "text-[#C24152]",
    dotCls: "bg-[#C24152]",
  },
  unknown: {
    label: "Unknown",
    labelKey: "stress.unknown",
    bgCls: "bg-[#edf5f4]",
    textCls: "text-[#64766E]",
    dotCls: "bg-[#64766E]",
  },
};

export function StressBadge({ level, stale }: { level?: StressLevel | undefined; stale?: boolean }) {
  const t = useT();
  if (!level) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#edf5f4] px-2 py-0.5 text-xs font-medium text-[#64766E]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#64766E]" />
        {t("stress.none") || "Unknown"}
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
      <span>{t(s.labelKey) || s.label}</span>
      {stale && (
        <span className="ml-0.5 rounded-sm border border-dashed border-current/30 px-1 py-0 text-[9px] uppercase opacity-75">
          {t("stress.stale") || "stale"}
        </span>
      )}
    </span>
  );
}
