import { useEffect, useState } from "react";
import { parseTaskDetail, parseTaskPage, taskPath, type Cursor } from "../api/contracts";
import { parseMembers } from "../api/management";
import { useResource } from "../api/resources";
import { TaskReminders } from "../components/TaskReminders";
import { ErrorState, Loading } from "../components/States";
export function RemindersPage() {
  const [cursor, setCursor] = useState<Cursor | null>(null); const [history, setHistory] = useState<(Cursor | null)[]>([]); const list = useResource(taskPath("", cursor), parseTaskPage); const [selected, setSelected] = useState("");
  useEffect(() => { if (list.data && !list.data.items.some(task => task.id === selected)) setSelected(list.data.items[0]?.id ?? ""); }, [list.data, selected]);
  return <><div className="page-head"><h1>التذكيرات الدائمة</h1></div><section className="priority-card"><p>اختر مهمة فعلية من صفحة المهام المسموح لك بها. لا توجد بيانات أو إشعارات تجريبية.</p>{list.loading ? <Loading /> : list.error ? <ErrorState error={list.error} retry={list.refresh} /> : list.data?.items.length ? <label className="filter">المهمة<select value={selected} onChange={event => setSelected(event.target.value)}>{list.data.items.map(task => <option key={task.id} value={task.id}>{task.publicReference} · {new Date(task.dueAt).toLocaleDateString("ar-SY")}</option>)}</select></label> : <p role="status">لا توجد مهام في هذه الصفحة.</p>}<div className="pagination"><button className="outline" disabled={list.loading || !history.length} onClick={() => { setCursor(history.at(-1)!); setHistory(previous => previous.slice(0,-1)); }}>السابق</button><button className="outline" disabled={list.loading || !list.data?.nextCursor} onClick={() => { setHistory(previous => [...previous, cursor]); setCursor(list.data!.nextCursor); }}>التالي</button></div></section>{selected && <SelectedReminders key={selected} id={selected} />}</>;
}
function SelectedReminders({ id }: { id: string }) { const task = useResource(`/api/v1/tasks/${id}`, parseTaskDetail); const members = useResource(`/api/v1/tasks/${id}/members`, parseMembers); return task.loading ? <Loading /> : task.error ? <ErrorState error={task.error} retry={task.refresh} /> : task.data && <TaskReminders task={task.data} members={members.data ?? []} />; }
