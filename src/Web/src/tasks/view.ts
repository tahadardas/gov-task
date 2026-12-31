import type { Task } from "../api/contracts";
export type TaskSort = "due-asc" | "due-desc" | "priority-desc" | "reference";
const normalize = (text: string) => text.normalize("NFKC").replace(/[\u0640\u064b-\u065f\u0670]/g, "").toLocaleLowerCase("ar");
export function taskView(items: readonly Task[], titles: Readonly<Record<string, string>>, options: { query: string; priority: string; overdueOnly: boolean; sort: TaskSort }, now = Date.now()): Task[] {
  const query = normalize(options.query.trim());
  return items.filter(task => (!query || normalize(`${task.publicReference} ${titles[task.id] ?? ""}`).includes(query)) && (!options.priority || String(task.priority) === options.priority) && (!options.overdueOnly || ![4,5].includes(task.phase) && Date.parse(task.dueAt) < now)).slice().sort((a, b) => {
    const tie = a.id.localeCompare(b.id);
    if (options.sort === "priority-desc") return b.priority - a.priority || Date.parse(a.dueAt) - Date.parse(b.dueAt) || tie;
    if (options.sort === "reference") return a.publicReference.localeCompare(b.publicReference, "ar", { numeric: true }) || tie;
    return (Date.parse(a.dueAt) - Date.parse(b.dueAt)) * (options.sort === "due-desc" ? -1 : 1) || tie;
  });
}
