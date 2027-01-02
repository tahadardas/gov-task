import { useEffect, useState } from "react";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import { LoginPage } from "./auth/LoginPage";
import { ErrorState } from "./components/States";
import { DashboardPage } from "./pages/DashboardPage";
import { TasksPage } from "./pages/TasksPage";
import { CalendarPage } from "./pages/CalendarPage";
import { useRoute, type Route } from "./routing";
import { NetworkState } from "./components/NetworkState";
import { UsersPage } from "./pages/UsersPage";
import { DevicesPage } from "./pages/DevicesPage";
import { TaskDetailPage } from "./pages/TaskDetailPage";
import { ReportsPage } from "./pages/ReportsPage";
import { CryptoSetupPage } from "./pages/CryptoSetupPage";
import { E2EEProvider } from "./e2ee/Context";
import { permitted, type Session } from "./api/contracts";
import { AuditPage } from "./pages/AuditPage";
import { RemindersPage } from "./pages/RemindersPage";
import { ChatsPage } from "./pages/ChatsPage";
import { ObstaclesPage } from "./pages/ObstaclesPage";
import { FinancePage } from "./pages/FinancePage";
import { PermissionsPage } from "./pages/PermissionsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AppShell, type Crumb } from "./shell/AppShell";
import { navItemFor } from "./shell/navigation";
import { NavProvider, Link } from "./ui/Link";
import { ThemeProvider } from "./ui/theme";
import { ToastProvider, useToast } from "./ui/Toast";
import { resetTitleCache } from "./tasks/titles";
import { Skeleton } from "./ui/Skeleton";
import { errorMessage } from "./api/client";
import { AppErrorBoundary } from "./components/AppErrorBoundary";

function crumbsFor(route: Route): Crumb[] {
  const home: Crumb = { label: "الرئيسية", to: "/dashboard" };
  if (route.startsWith("/tasks/")) return [home, { label: "المهمات", to: "/tasks" }, { label: "تفاصيل المهمة" }];
  const found = navItemFor(route);
  if (!found || route === "/dashboard") return [home];
  return [home, { label: found.group.label }, { label: found.item.label }];
}

function Forbidden() { return <section className="state"><h1>لا تملك صلاحية عرض هذه الصفحة</h1><p>تواصل مع صاحب الصلاحية إذا كنت تحتاج إلى هذا القسم.</p><Link to="/dashboard" className="btn btn-secondary">العودة إلى لوحة القيادة</Link></section>; }

function page(route: Route, session: Session) {
  switch (route) {
    case "/dashboard": case "/login": return <DashboardPage />;
    case "/tasks": return <TasksPage />;
    case "/calendar": return <CalendarPage />;
    case "/reminders": return <RemindersPage />;
    case "/chats": return <ChatsPage />;
    case "/obstacles": return <ObstaclesPage />;
    case "/finance": return <FinancePage />;
    case "/reports": return permitted(session, "reports.read") ? <ReportsPage /> : <Forbidden />;
    case "/users": return permitted(session, "users.manage") ? <UsersPage /> : <Forbidden />;
    case "/permissions": return session.role === "principal" ? <PermissionsPage /> : <Forbidden />;
    case "/devices": return <DevicesPage />;
    case "/audit": return permitted(session, "audit.read") ? <AuditPage /> : <Forbidden />;
    case "/settings": return <SettingsPage />;
    case "/crypto": return <CryptoSetupPage />;
    default:
      if (route.startsWith("/tasks/")) return <TaskDetailPage key={route} id={route.slice(7)} />;
      return <section className="state"><h1>الصفحة غير موجودة</h1><Link to="/dashboard" className="btn btn-secondary">العودة إلى لوحة القيادة</Link></section>;
  }
}

function AuthenticatedApp() {
  const { session, loading, error, refresh, logout } = useAuth();
  const { route, navigate } = useRoute();
  const toast = useToast();
  const [loggingOut, setLoggingOut] = useState(false);
  useEffect(() => { resetTitleCache(session ? `${session.userId}:${session.deviceId}` : ""); }, [session?.userId, session?.deviceId]);
  useEffect(() => { if (session && route === "/login") navigate("/dashboard", { replace: true }); }, [session, route]);
  async function endSession() {
    setLoggingOut(true);
    try { await logout(); resetTitleCache(); } catch (reason) { toast(errorMessage(reason), "danger"); } finally { setLoggingOut(false); }
  }
  if (loading) return <main className="login-screen simple" aria-busy="true"><div className="skeleton-card boot-card" role="status"><img src="/eagle-gold.png" alt="" width={56} height={56} /><Skeleton width="60%" height={18} /><Skeleton width="80%" /><span className="sr-only">جارٍ التحقق من الجلسة…</span></div></main>;
  if (error) return <main className="login-screen simple"><ErrorState error={error} retry={refresh} /></main>;
  if (!session) return <LoginPage />;
  return <NavProvider value={navigate}>
    <AppShell route={route} crumbs={crumbsFor(route)} onLogout={() => void endSession()} loggingOut={loggingOut}>
      <NetworkState />
      {page(route, session)}
    </AppShell>
  </NavProvider>;
}

export default function App() {
  return <AppErrorBoundary><ThemeProvider><ToastProvider><AuthProvider><E2EEProvider><AuthenticatedApp /></E2EEProvider></AuthProvider></ToastProvider></ThemeProvider></AppErrorBoundary>;
}
