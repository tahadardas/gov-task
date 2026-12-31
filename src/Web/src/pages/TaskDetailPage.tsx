import { parseTaskDetail, phases, priorities } from "../api/contracts";
import { parseMembers } from "../api/management";
import { useMutation, useResource } from "../api/resources";
import { useAuth } from "../auth/AuthContext";
import { MutationState } from "../components/MutationState";
import { ErrorState, Loading } from "../components/States";
import { EncryptedChannel } from "../components/EncryptedChannel";
import { TaskWorkflow } from "../components/TaskWorkflow";
import { TaskMetadataEditor } from "../components/TaskMetadataEditor";
import { TaskReminders } from "../components/TaskReminders";
import { OwnerTransfer } from "../components/OwnerTransfer";
export { reminderRequest } from "../tasks/reminders";
export function TaskDetailPage({ id }: { id: string }) {
  const { api, session } = useAuth(); const path = `/api/v1/tasks/${id}`; const task = useResource(path, parseTaskDetail); const members = useResource(`${path}/members`, parseMembers); const receipt = useMutation();
  const refresh = () => { task.refresh(); members.refresh(); };
  return <><div className="page-head"><div><h1>بيانات المهمة</h1><p><bdi>{id}</bdi></p></div><button className="outline" disabled={task.loading || receipt.pending} onClick={refresh}>تحديث البيانات</button></div>
    <section className="priority-card">{task.loading ? <Loading /> : task.error ? <ErrorState error={task.error} retry={task.refresh} /> : task.data && <><h2><bdi>{task.data.publicReference}</bdi></h2><dl className="metadata"><dt>المرحلة</dt><dd>{phases[task.data.phase]}</dd><dt>الأولوية</dt><dd>{priorities[task.data.priority]}</dd><dt>الاستحقاق</dt><dd><time dateTime={task.data.dueAt}>{new Date(task.data.dueAt).toLocaleString("ar-SY")}</time></dd><dt>المراجعة</dt><dd>{task.data.revision}</dd></dl>
      {[1,2].includes(task.data.phase) && members.data?.some(row => row.personId === session?.userId && row.acknowledgedAt === null) && !receipt.success && <><p>تأكيد استلامك أنت فقط؛ فتح المهمة لا يؤكد استلامها ولا استلام الآخرين.</p><button className="primary" disabled={receipt.pending} onClick={() => void receipt.run(async () => { await api.request(`${path}/acknowledge`, { method: "POST", body: { expectedRevision: task.data!.revision } }); refresh(); })}>تأكيد استلامي</button></>}<MutationState {...receipt} /></>}</section>
    {task.data && <><TaskMetadataEditor task={task.data} refresh={task.refresh} /><EncryptedChannel taskId={id} owner={task.data.ownerId === session?.userId} financeAccess={members.data?.find(row => row.personId === session?.userId)?.moneyAccess ?? "none"} members={members.data ?? []} /><TaskWorkflow task={task.data} members={members.data ?? []} refresh={refresh} /><OwnerTransfer task={task.data} refresh={refresh} /><TaskReminders key={id} task={task.data} members={members.data ?? []} /></>}
  </>;
}
