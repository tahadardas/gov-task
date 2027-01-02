import { AlertOctagon, Bell, CalendarDays, ClipboardList, FileBarChart, KeyRound, LayoutDashboard, MessagesSquare, ScrollText, Settings, ShieldCheck, Smartphone, Users, Wallet, type LucideIcon } from "lucide-react";
import { permitted, type Session } from "../api/contracts";
import type { StaticRoute } from "../routing";

export type NavItem = { path: StaticRoute; label: string; icon: LucideIcon; visible?: (session: Session) => boolean };
export type NavGroup = { label: string; items: NavItem[] };

export const roleLabels: Record<string, string> = { principal: "صاحب الصلاحية", manager: "مدير", employee: "موظف", technical: "مشرف تقني" };
export const isManager = (session: Session) => session.role === "principal" || session.role === "manager";

export const navigation: NavGroup[] = [
  { label: "العمل اليومي", items: [
    { path: "/dashboard", label: "لوحة القيادة", icon: LayoutDashboard },
    { path: "/tasks", label: "المهمات", icon: ClipboardList },
    { path: "/calendar", label: "التقويم", icon: CalendarDays },
    { path: "/reminders", label: "التذكيرات", icon: Bell }
  ] },
  { label: "التواصل والمتابعة", items: [
    { path: "/chats", label: "المحادثات", icon: MessagesSquare },
    { path: "/obstacles", label: "المعوقات", icon: AlertOctagon }
  ] },
  { label: "المالية والتقارير", items: [
    { path: "/finance", label: "الفواتير والمصاريف", icon: Wallet },
    { path: "/reports", label: "التقارير", icon: FileBarChart, visible: session => permitted(session, "reports.read") }
  ] },
  { label: "الإدارة", items: [
    { path: "/users", label: "الموظفون", icon: Users, visible: session => permitted(session, "users.manage") },
    { path: "/permissions", label: "الصلاحيات", icon: KeyRound, visible: session => session.role === "principal" },
    { path: "/devices", label: "الأجهزة المعتمدة", icon: Smartphone },
    { path: "/audit", label: "سجل التدقيق", icon: ScrollText, visible: session => permitted(session, "audit.read") }
  ] },
  { label: "النظام", items: [
    { path: "/crypto", label: "هوية التشفير", icon: ShieldCheck },
    { path: "/settings", label: "الإعدادات", icon: Settings }
  ] }
];

export function visibleNavigation(session: Session): NavGroup[] {
  return navigation.map(group => ({ ...group, items: group.items.filter(item => !item.visible || item.visible(session)) })).filter(group => group.items.length > 0);
}

export function navItemFor(route: string): { group: NavGroup; item: NavItem } | null {
  const path = route.startsWith("/tasks/") ? "/tasks" : route;
  for (const group of navigation) for (const item of group.items) if (item.path === path) return { group, item };
  return null;
}
