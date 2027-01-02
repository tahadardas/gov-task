import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, LogOut, Menu, Monitor, Moon, PanelRightClose, PanelRightOpen, Settings, Sun, X } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { Link, useNavigate } from "../ui/Link";
import { useTheme, themeLabels, type ThemePreference } from "../ui/theme";
import { initials } from "../ui/format";
import { navItemFor, roleLabels, visibleNavigation } from "./navigation";
import { NotificationCenter } from "./NotificationCenter";
import { GlobalSearch } from "./GlobalSearch";
import type { Route } from "../routing";

const collapseKey = "govtask.ui.sidebar.collapsed";
const readCollapsed = () => { try { return localStorage.getItem(collapseKey) === "1"; } catch { return false; } };

export type Crumb = { label: string; to?: import("../routing").Target };

export function AppShell({ route, crumbs, children, onLogout, loggingOut }: { route: Route; crumbs: Crumb[]; children: ReactNode; onLogout: () => void; loggingOut: boolean }) {
  const { session } = useAuth();
  const [mobileNav, setMobileNav] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  useEffect(() => { setMobileNav(false); }, [route]);
  useEffect(() => { try { localStorage.setItem(collapseKey, collapsed ? "1" : "0"); } catch { /* preference only */ } }, [collapsed]);
  if (!session) return null;
  const groups = visibleNavigation(session);
  const current = navItemFor(route)?.item.path;
  return <div className={`app-shell ${collapsed ? "collapsed" : ""}`}>
    <a className="skip-link" href="#main-content">تخطَّ إلى المحتوى</a>
    <aside className={`sidebar ${mobileNav ? "open" : ""}`} aria-label="القائمة الرئيسية">
      <button className="mobile-close" onClick={() => setMobileNav(false)} aria-label="إغلاق القائمة"><X /></button>
      <div className="brand"><img src="/eagle-gold.png" alt="شعار الجمهورية العربية السورية" /><div className="brand-text"><strong>منظومة المهمات</strong><span>إدارة المهمات الحكومية</span></div></div>
      <nav aria-label="التنقل الرئيسي" className="stack">
        {groups.map(group => <div className="nav-group" key={group.label} role="group" aria-label={group.label}>
          <span className="nav-group-label">{group.label}</span>
          {group.items.map(({ path, label, icon: Icon }) => <Link key={path} to={path} className={`nav-link ${current === path ? "active" : ""}`} aria-current={current === path ? "page" : undefined} title={collapsed ? label : undefined} onNavigate={() => setMobileNav(false)}>
            <Icon aria-hidden="true" /><span>{label}</span>
          </Link>)}
        </div>)}
      </nav>
      <div className="sidebar-foot">
        <span className="foot-text">اتصال آمن · {roleLabels[session.role] ?? session.role}</span>
        <button className="sidebar-toggle" onClick={() => setCollapsed(value => !value)} aria-pressed={collapsed} aria-label={collapsed ? "توسيع القائمة" : "طي القائمة"}>
          {collapsed ? <PanelRightOpen size={16} /> : <PanelRightClose size={16} />}<span>{collapsed ? "توسيع" : "طي القائمة"}</span>
        </button>
      </div>
    </aside>
    {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} aria-label="إغلاق القائمة" />}
    <div className="main">
      <header className="topbar">
        <button className="icon-btn mobile-menu" onClick={() => setMobileNav(true)} aria-label="فتح القائمة"><Menu /></button>
        <GlobalSearch />
        <div className="topbar-actions">
          <NotificationCenter />
          <AccountMenu onLogout={onLogout} loggingOut={loggingOut} />
        </div>
      </header>
      <main className="content" id="main-content" tabIndex={-1}>
        {crumbs.length > 1 && <nav className="breadcrumbs" aria-label="مسار التنقل"><ol>{crumbs.map((crumb, index) => <li key={index}>
          {index > 0 && <ChevronLeft aria-hidden="true" />}
          {crumb.to && index < crumbs.length - 1 ? <Link to={crumb.to}>{crumb.label}</Link> : <span aria-current={index === crumbs.length - 1 ? "page" : undefined}>{crumb.label}</span>}
        </li>)}</ol></nav>}
        {children}
      </main>
    </div>
  </div>;
}

const themeIcons: Record<ThemePreference, typeof Sun> = { light: Sun, dark: Moon, system: Monitor };

function AccountMenu({ onLogout, loggingOut }: { onLogout: () => void; loggingOut: boolean }) {
  const { session } = useAuth(); const navigate = useNavigate(); const { preference, setPreference } = useTheme();
  const [open, setOpen] = useState(false); const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown); document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  if (!session) return null;
  const name = session.displayName ?? "المستخدم";
  return <div className="popover-anchor" ref={root}>
    <button className="account-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span className="avatar avatar-sm" aria-hidden="true">{initials(name)}</span>
      <span className="account-text stack-sm"><span>{name}</span><span className="role">{roleLabels[session.role] ?? session.role}</span></span>
    </button>
    {open && <div className="menu" role="menu">
      <div className="menu-label">المظهر</div>
      <div className="segmented theme-switch" role="group" aria-label="المظهر">{(["light", "dark", "system"] as ThemePreference[]).map(value => { const Icon = themeIcons[value]; return <button key={value} aria-pressed={preference === value} onClick={() => setPreference(value)}><Icon size={14} aria-hidden="true" />{themeLabels[value]}</button>; })}</div>
      <div className="menu-sep" />
      <button role="menuitem" className="menu-item" onClick={() => { setOpen(false); navigate("/settings"); }}><Settings size={16} />الإعدادات والأمان</button>
      <button role="menuitem" className="menu-item danger" disabled={loggingOut} onClick={() => { setOpen(false); onLogout(); }}><LogOut size={16} />{loggingOut ? "جارٍ الخروج…" : "تسجيل الخروج"}</button>
    </div>}
  </div>;
}
