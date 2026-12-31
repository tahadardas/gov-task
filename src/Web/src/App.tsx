import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle, Bell, CalendarDays, Check, ChevronLeft, ClipboardCheck, Coins,
  FileText, Filter, Flag, Gauge, HeartPulse, Home, Menu, MessageCircle,
  MoreHorizontal, Paperclip, Plus, Search, Settings, Users, X
} from "lucide-react";

type Status = "قيد التنفيذ" | "متأخرة" | "بانتظار الرد" | "للاعتماد" | "جديدة";
type Priority = "عاجلة" | "عالية" | "عادية";
type Task = { id: string; title: string; employee: string; due: string; status: Status; priority: Priority; icon: "heart" | "document" | "plane" | "receipt" | "handshake" };

const tasks: Task[] = [
  { id: "t-1", title: "تجديد وثيقة سفر", employee: "سارة عمر", due: "أمس", status: "متأخرة", priority: "عاجلة", icon: "document" },
  { id: "t-2", title: "متابعة طلب علاج", employee: "أحمد علي", due: "اليوم", status: "قيد التنفيذ", priority: "عاجلة", icon: "heart" },
  { id: "t-3", title: "تنسيق رحلة عودة", employee: "ريم حسن", due: "اليوم", status: "بانتظار الرد", priority: "عالية", icon: "plane" },
  { id: "t-4", title: "اعتماد فاتورة إقامة", employee: "عمر خالد", due: "اليوم", status: "للاعتماد", priority: "عالية", icon: "receipt" },
  { id: "t-5", title: "تدقيق الوثائق", employee: "نور فادي", due: "غداً", status: "قيد التنفيذ", priority: "عادية", icon: "document" },
  { id: "t-6", title: "مراجعة طلب مساعدة", employee: "ليلى أنس", due: "غداً", status: "جديدة", priority: "عادية", icon: "handshake" }
];

const nav = [
  ["لوحة القيادة", Gauge], ["المهمات", ClipboardCheck], ["التقويم", CalendarDays],
  ["المحادثات", MessageCircle], ["المصاريف", Coins], ["التقارير", FileText],
  ["الموظفون", Users], ["الإعدادات", Settings]
] as const;

const iconFor = (name: Task["icon"]) => ({ heart: HeartPulse, document: FileText, plane: CalendarDays, receipt: FileText, handshake: Users }[name]);

function App() {
  const [active, setActive] = useState("لوحة القيادة");
  const [query, setQuery] = useState("");
  const [mobileNav, setMobileNav] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [serviceOnline, setServiceOnline] = useState<boolean | null>(null);
  useEffect(() => {
    const apiBase = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:5080";
    const controller = new AbortController();
    fetch(`${apiBase}/api/v1/health`, { signal: controller.signal }).then((response) => setServiceOnline(response.ok)).catch(() => setServiceOnline(false));
    return () => controller.abort();
  }, []);
  const filtered = useMemo(() => tasks.filter((task) => `${task.title} ${task.employee}`.includes(query)), [query]);
  const today = new Intl.DateTimeFormat("ar-SY", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
      <button className="mobile-close" onClick={() => setMobileNav(false)} aria-label="إغلاق القائمة"><X /></button>
      <div className="brand"><img src="/eagle-gold.png" alt="" /><div><strong>منظومة</strong><strong>المهمات</strong></div></div>
      <nav>{nav.map(([label, Icon]) => <button key={label} className={active === label ? "active" : ""} onClick={() => { setActive(label); setMobileNav(false); }}><Icon size={22} /><span>{label}</span></button>)}</nav>
      <div className="sidebar-foot"><span className={`status-dot ${serviceOnline === false ? "offline" : ""}`} /> {serviceOnline === true ? "API متصل" : serviceOnline === false ? "API غير متصل" : "جاري فحص API"}</div>
    </aside>
    {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} aria-label="إغلاق القائمة" />}
    <main className="main">
      <header className="topbar"><button className="mobile-menu" onClick={() => setMobileNav(true)} aria-label="فتح القائمة"><Menu /></button><div className="search"><Search size={20} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث عن مهمة" aria-label="البحث عن مهمة" /></div><button className="icon-btn" aria-label="التنبيهات"><Bell size={23} /><i /></button><div className="profile"><span>المدير</span><div className="avatar">م</div></div></header>
      <div className="content">
        <div className="page-head"><div><h1>{active === "لوحة القيادة" ? "نظرة عامة" : active}</h1><p>{today}</p></div><button className="primary" onClick={() => setShowNew(true)}><Plus size={23} /> مهمة جديدة</button></div>
        <section className="metrics" aria-label="ملخص المهمات"><Metric icon={<ClipboardCheck />} value="18" label="قيد التنفيذ" /><Metric icon={<CalendarDays />} value="6" label="تستحق اليوم" /><Metric icon={<AlertCircle />} value="3" label="متأخرة" tone="red" /><Metric icon={<Flag />} value="4" label="بانتظار الاعتماد" tone="gold" /></section>
        <section className="priority-card"><div className="section-head"><h2>المهمات ذات الأولوية</h2><button className="outline"><Filter size={17} /> تصفية</button></div><div className="task-table"><div className="table-row table-header"><span>المهمة</span><span>الموظف</span><span>الاستحقاق</span><span>الحالة</span><span>الأولوية</span><span /></div>{filtered.map((task) => { const Icon = iconFor(task.icon); return <div className="table-row" key={task.id}><span className="task-name"><Icon size={23} />{task.title}</span><span>{task.employee}</span><span>{task.due}</span><span><Badge status={task.status} /></span><span className={`priority ${task.priority}`}>{task.priority}<Flag size={17} /></span><button className="more" aria-label={`إجراءات ${task.title}`}><MoreHorizontal /></button></div>; })}</div><button className="all-link">عرض كل المهمات <ChevronLeft size={18} /></button></section>
      </div>
    </main>
    {showNew && <div className="modal-backdrop" role="presentation"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="new-task-title"><div className="modal-head"><h2 id="new-task-title">مهمة جديدة</h2><button className="icon-btn" onClick={() => setShowNew(false)} aria-label="إغلاق"><X /></button></div><label>عنوان المهمة<input placeholder="أدخل عنواناً محمياً" /></label><label>المسؤول<select defaultValue=""><option value="" disabled>اختر موظفاً</option><option>أحمد علي</option><option>سارة عمر</option><option>ريم حسن</option></select></label><label>الاستحقاق<input type="datetime-local" /></label><div className="modal-actions"><button className="outline" onClick={() => setShowNew(false)}>إلغاء</button><button className="primary" onClick={() => setShowNew(false)}><Check size={18} /> حفظ المسودة</button></div></section></div>}
  </div>;
}

function Metric({ icon, value, label, tone }: { icon: React.ReactNode; value: string; label: string; tone?: "red" | "gold" }) { return <article className={`metric ${tone ?? ""}`}><div className="metric-icon">{icon}</div><div><strong>{value}</strong><span>{label}</span></div></article>; }
function Badge({ status }: { status: Status }) { return <span className={`badge ${status === "متأخرة" ? "late" : status === "بانتظار الرد" || status === "للاعتماد" ? "waiting" : "progress"}`}>{status}</span>; }

export default App;
