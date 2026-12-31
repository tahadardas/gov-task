import { useState } from "react";
import { Bell, CalendarDays, ClipboardCheck, FileText, Gauge, Laptop, Menu, Shield, Users, X } from "lucide-react";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import { LoginPage } from "./auth/LoginPage";
import { ErrorState, Loading } from "./components/States";
import { DashboardPage } from "./pages/DashboardPage";
import { TasksPage } from "./pages/TasksPage";
import { useRoute } from "./routing";
import { NetworkState } from "./components/NetworkState";
import { errorMessage } from "./api/client";
import { UsersPage } from "./pages/UsersPage";
import { DevicesPage } from "./pages/DevicesPage";
import { TaskDetailPage } from "./pages/TaskDetailPage";
import { ReportsPage } from "./pages/ReportsPage";
import { CryptoSetupPage } from "./pages/CryptoSetupPage";
import { E2EEProvider } from "./e2ee/Context";
import { permitted } from "./api/contracts";
import { AuditPage } from "./pages/AuditPage";
import { RemindersPage } from "./pages/RemindersPage";

function AuthenticatedApp() {
  const { session, loading, error, refresh, logout } = useAuth();
  const { route, navigate } = useRoute();
  const [mobileNav, setMobileNav] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<unknown>(null);
  async function endSession() {
    setLoggingOut(true); setLogoutError(null);
    try { await logout(); } catch (reason) { setLogoutError(reason); } finally { setLoggingOut(false); }
  }
  if (loading) return <main dir="rtl" className="login-screen"><Loading /></main>;
  if (error) return <main dir="rtl" className="login-screen"><ErrorState error={error} retry={refresh} /></main>;
  if (!session) return <LoginPage />;
  const current = route === "/login" ? "/dashboard" : route;
  const nav = [["/dashboard", "لوحة القيادة", Gauge], ["/tasks", "المهمات", ClipboardCheck], ["/calendar", "التقويم", CalendarDays], ["/reminders", "التذكيرات", Bell], ...(permitted(session, "reports.read") ? [["/reports", "التقارير", FileText] as const] : []), ...(permitted(session, "audit.read") ? [["/audit", "التدقيق", Shield] as const] : []), ["/devices", "الأجهزة", Laptop], ["/crypto", "هوية التشفير", Shield], ...(permitted(session, "users.manage") ? [["/users", "المستخدمون", Users] as const] : [])] as const;
  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
      <button className="mobile-close" onClick={() => setMobileNav(false)} aria-label="إغلاق القائمة"><X /></button>
      <div className="brand"><img src="/eagle-gold.png" alt="" /><div><strong>منظومة</strong><strong>المهمات</strong></div></div>
      <nav aria-label="التنقل الرئيسي">{nav.map(([path, label, Icon]) => <a
        key={path} href={path} className={current === path || (path === "/tasks" && current.startsWith("/tasks/")) ? "active" : ""}
        aria-current={current === path ? "page" : undefined}
        onClick={event => {
          if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
            event.preventDefault(); navigate(path); setMobileNav(false);
          }
        }}
      ><Icon size={22} /><span>{label}</span></a>)}</nav>
      <div className="sidebar-foot">جلسة مصادق عليها · {session.role}</div>
    </aside>
    {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} aria-label="إغلاق القائمة" />}
    <main className="main">
      <header className="topbar">
        <button className="mobile-menu" onClick={() => setMobileNav(true)} aria-label="فتح القائمة"><Menu /></button>
        <div className="profile"><span>المستخدم: <bdi>{session.userId}</bdi></span></div>
        <button className="outline logout" disabled={loggingOut} onClick={endSession}>{loggingOut ? "جارٍ الخروج…" : "تسجيل الخروج"}</button>
      </header>
      <div className="content">
        <NetworkState />
        {logoutError !== null && <p className="state error" role="alert">{errorMessage(logoutError)}</p>}
        {current === "/dashboard" ? <DashboardPage /> : current === "/tasks" ? <TasksPage /> : current === "/calendar" ? <TasksPage calendar /> : current === "/reminders" ? <RemindersPage /> : current === "/users" ? <UsersPage /> : current === "/devices" ? <DevicesPage /> : current === "/reports" ? <ReportsPage /> : current === "/audit" ? <AuditPage /> : current === "/crypto" ? <CryptoSetupPage /> : current.startsWith("/tasks/") ? <TaskDetailPage key={current} id={current.slice(7)} /> : <section className="state">
          <h1>الصفحة غير موجودة</h1>
          <a href="/dashboard" onClick={event => { event.preventDefault(); navigate("/dashboard"); }}>العودة للوحة القيادة</a>
        </section>}
      </div>
    </main>
  </div>;
}
export default function App() { return <AuthProvider><E2EEProvider><AuthenticatedApp /></E2EEProvider></AuthProvider>; }
