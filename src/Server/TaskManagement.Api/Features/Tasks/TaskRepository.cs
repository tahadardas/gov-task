using System.Security.Cryptography;
using System.Text.Json;
using Npgsql;
using NpgsqlTypes;
using TaskManagement.Api.Database;

namespace TaskManagement.Api.Features.Tasks;

public sealed class TaskRepository(DatabaseSession db)
{
    public Task<TaskPage> ListAsync(Actor actor, int limit, DateTimeOffset? due, Guid? after, TaskPhase? phase, CancellationToken ct) => ListAsync(actor, new TaskListQuery(limit, due, after, phase), ct);

    public Task<TaskPage> ListAsync(Actor actor, TaskListQuery q, CancellationToken ct) => db.Run(actor, async (c, tx) =>
    {
        // Only public metadata is filtered server-side; encrypted titles are searched locally by authorised clients.
        await using var cmd = new NpgsqlCommand($$"""
            SELECT id,public_reference,phase::text,priority,due_at,revision,owner_id,changed_at,
              (SELECT m.person_id FROM core.task_member m WHERE m.task_id=t.id AND m.lead AND m.removed_at IS NULL LIMIT 1),
              ARRAY(SELECT m.person_id FROM core.task_member m WHERE m.task_id=t.id AND m.removed_at IS NULL ORDER BY m.lead DESC,m.person_id LIMIT 8),
              (SELECT count(*) FROM core.task_member m WHERE m.task_id=t.id AND m.removed_at IS NULL)::int
            FROM core.task t
            WHERE (@phase IS NULL OR phase::text=@phase)
              AND (@priority IS NULL OR priority=@priority)
              AND (@q IS NULL OR public_reference ILIKE '%'||@q||'%' ESCAPE '\')
              AND (@from IS NULL OR due_at>=@from) AND (@to IS NULL OR due_at<@to)
              AND (@view IS NULL
                OR (@view='active' AND phase='active')
                OR (@view='dueToday' AND (due_at AT TIME ZONE 'Asia/Damascus')::date=(now() AT TIME ZONE 'Asia/Damascus')::date AND phase NOT IN ('closed','cancelled'))
                OR (@view='overdue' AND due_at<now() AND phase NOT IN ('closed','cancelled'))
                OR (@view='awaitingReceipt' AND phase IN('assigned','active') AND EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=t.id AND m.removed_at IS NULL AND m.acknowledged_at IS NULL))
                OR (@view='awaitingReview' AND phase='review')
                OR (@view='open' AND phase NOT IN ('closed','cancelled')))
              AND (@due IS NULL OR (due_at,id) {{(q.Descending ? "<" : ">")}} (@due,@after))
            ORDER BY {{(q.Descending ? "due_at DESC,id DESC" : "due_at,id")}} LIMIT @limit
            """, c, tx);
        cmd.Parameters.AddWithValue("phase", NpgsqlDbType.Text, q.Phase?.ToString().ToLowerInvariant() ?? (object)DBNull.Value);
        cmd.Parameters.AddWithValue("priority", NpgsqlDbType.Integer, q.Priority.HasValue ? (int)q.Priority.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("q", NpgsqlDbType.Text, q.Search is { Length: > 0 } text ? text.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") : DBNull.Value);
        cmd.Parameters.AddWithValue("from", NpgsqlDbType.TimestampTz, q.From?.UtcDateTime ?? (object)DBNull.Value);
        cmd.Parameters.AddWithValue("to", NpgsqlDbType.TimestampTz, q.To?.UtcDateTime ?? (object)DBNull.Value);
        cmd.Parameters.AddWithValue("view", NpgsqlDbType.Text, q.View ?? (object)DBNull.Value);
        cmd.Parameters.AddWithValue("due", NpgsqlDbType.TimestampTz, q.AfterDueAt?.UtcDateTime ?? (object)DBNull.Value);
        cmd.Parameters.AddWithValue("after", q.AfterId ?? Guid.Empty); cmd.Parameters.AddWithValue("limit", q.Limit + 1);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        var rows = new List<TaskListItem>();
        while (await reader.ReadAsync(ct)) rows.Add(Read(reader) with
        {
            UpdatedAt = new DateTimeOffset(DateTime.SpecifyKind(reader.GetDateTime(7), DateTimeKind.Utc)),
            LeadId = reader.IsDBNull(8) ? null : reader.GetGuid(8),
            Members = reader.GetFieldValue<Guid[]>(9), MemberCount = reader.GetInt32(10)
        });
        var more = rows.Count > q.Limit;
        if (more) rows.RemoveAt(rows.Count - 1);
        return new TaskPage(rows, more ? new(rows[^1].DueAt, rows[^1].Id) : null);
    }, ct);

    public Task<TaskListItem> GetAsync(Actor a, Guid id, CancellationToken ct) => db.Run(a, (c, t) => Get(c, t, id, false, ct), ct);
    public Task<TaskListItem> TransferOwnerAsync(Actor a,Guid id,OwnerTransferRequest q,CancellationToken ct)=>db.Run(a,async(c,tx)=>{
        await Get(c,tx,id,false,ct);await using var cmd=new NpgsqlCommand("SELECT core.transfer_owner(@task,@owner,@revision)",c,tx);cmd.Parameters.AddWithValue("task",id);cmd.Parameters.AddWithValue("owner",q.NewOwnerId);cmd.Parameters.AddWithValue("revision",q.ExpectedRevision);await cmd.ExecuteScalarAsync(ct);return await Get(c,tx,id,false,ct);
    },ct);
    public Task<TaskListItem> UpdateAsync(Actor a,Guid id,UpdateTaskRequest r,CancellationToken ct)
    {
        if(!a.Manager||!Enum.IsDefined(r.Priority)||r.DueAt<=DateTimeOffset.UtcNow)throw new ApiFailure(400,"invalid_task_update");var payload=r.EncryptedPayload is null?null:TaskRules.Decode(r.EncryptedPayload);
        return db.Run(a,async(c,tx)=>{var old=await Get(c,tx,id,true,ct);await RequireOwner(c,tx,a,id,ct);if(old.Revision!=r.ExpectedRevision||old.Phase is TaskPhase.Closed or TaskPhase.Cancelled)throw new ApiFailure(409,"revision_or_phase_conflict");if(payload is not null&&old.Phase!=TaskPhase.Draft)throw new ApiFailure(409,"draft_only_payload_edit");
            await using var cmd=new NpgsqlCommand("UPDATE core.task SET priority=@p,due_at=@due,encrypted_payload=coalesce(@payload,encrypted_payload),revision=revision+1,changed_at=now() WHERE id=@id",c,tx);cmd.Parameters.AddWithValue("p",(short)r.Priority);cmd.Parameters.AddWithValue("due",r.DueAt.UtcDateTime);cmd.Parameters.AddWithValue("payload",NpgsqlDbType.Bytea,payload??(object)DBNull.Value);cmd.Parameters.AddWithValue("id",id);await cmd.ExecuteNonQueryAsync(ct);
            if(r.DueAt!=old.DueAt){await using var jobs=new NpgsqlCommand("SELECT jobs.reschedule_due(@task,@delta)",c,tx);jobs.Parameters.AddWithValue("task",id);jobs.Parameters.AddWithValue("delta",r.DueAt-old.DueAt);await jobs.ExecuteScalarAsync(ct);}
            await DatabaseSession.Audit(c,tx,a,"task.updated",id,ct);return await Get(c,tx,id,false,ct);
        },ct);
    }
    public Task<object> MembersAsync(Actor a,Guid id,CancellationToken ct)=>db.Run<object>(a,async(c,tx)=>
    {await Get(c,tx,id,false,ct);await using var cmd=new NpgsqlCommand("SELECT person_id,acknowledged_at,lead,chat,money_access FROM core.task_member WHERE task_id=@id AND removed_at IS NULL ORDER BY person_id LIMIT 100",c,tx);cmd.Parameters.AddWithValue("id",id);await using var rd=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await rd.ReadAsync(ct))items.Add(new{personId=rd.GetGuid(0),acknowledgedAt=rd.IsDBNull(1)?(DateTime?)null:rd.GetDateTime(1),lead=rd.GetBoolean(2),chat=rd.GetBoolean(3),moneyAccess=rd.GetString(4)});return new{items};},ct);
    public Task<object> HistoryAsync(Actor a,Guid id,long after,CancellationToken ct)=>db.Run<object>(a,async(c,tx)=>
    {if(after<0)throw new ApiFailure(400,"invalid_cursor");await Get(c,tx,id,false,ct);await using var cmd=new NpgsqlCommand("SELECT from_phase::text,to_phase::text,actor_id,revision,created_at,core.work_history_proof(id)::text FROM core.task_transition WHERE task_id=@id AND revision>@after ORDER BY revision LIMIT 100",c,tx);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("after",after);await using var rd=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await rd.ReadAsync(ct)){if(rd.IsDBNull(5))items.Add(new{from=rd.GetString(0),to=rd.GetString(1),actorId=rd.GetGuid(2),revision=rd.GetInt64(3),createdAt=rd.GetDateTime(4)});else{var proof=JsonSerializer.Deserialize<JsonElement>(rd.GetString(5));items.Add(new{from=rd.GetString(0),to=rd.GetString(1),actorId=rd.GetGuid(2),revision=rd.GetInt64(3),createdAt=rd.GetDateTime(4),encryptedReason=proof.GetProperty("encryptedReason"),messageId=proof.GetProperty("messageId"),epoch=proof.GetProperty("epoch"),packetId=proof.GetProperty("packetId")});}}return new{items};},ct);
    public Task<TaskListItem> CreateAsync(Actor a, CreateTaskRequest r, CancellationToken ct)
    {
        if (!a.Manager) throw new ApiFailure(403, "manager_required");
        if (r.IdempotencyKey == Guid.Empty || !Enum.IsDefined(r.Priority) || r.DueAt <= DateTimeOffset.UtcNow || r.TimeZone != "Asia/Damascus") throw new ApiFailure(400, "invalid_task");
        var payload = TaskRules.Decode(r.EncryptedPayload);
        var hash = SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(r));
        return db.Run(a, async (c, tx) =>
        {
            // A transaction advisory lock serializes retries before inspecting the durable key.
            await using (var l = new NpgsqlCommand("SELECT pg_advisory_xact_lock(hashtextextended(@key,0))", c, tx))
            { l.Parameters.AddWithValue("key", $"{a.UserId}:{r.IdempotencyKey}"); await l.ExecuteScalarAsync(ct); }
            await using (var old = new NpgsqlCommand("SELECT request_hash,entity_id,operation FROM core.idempotency WHERE actor_id=@u AND key=@key", c, tx))
            {
                old.Parameters.AddWithValue("u", a.UserId); old.Parameters.AddWithValue("key", r.IdempotencyKey);
                await using var rd = await old.ExecuteReaderAsync(ct);
                if (await rd.ReadAsync(ct))
                {
                    if (!CryptographicOperations.FixedTimeEquals(rd.GetFieldValue<byte[]>(0), hash) || rd.GetString(2) != "task.create") throw new ApiFailure(409, "idempotency_conflict");
                    var oldId = rd.GetGuid(1); await rd.DisposeAsync(); return await Get(c, tx, oldId, false, ct);
                }
            }
            var id = r.ClientGeneratedId ?? Guid.CreateVersion7();
            if(id==Guid.Empty)throw new ApiFailure(400,"invalid_task_id");
            await using var cmd = new NpgsqlCommand("INSERT INTO core.task(id,public_reference,encrypted_payload,priority,due_at,time_zone,owner_id) VALUES(@id,'T-'||to_char(now() AT TIME ZONE 'Asia/Damascus','YYYY')||'-'||lpad(nextval('core.task_reference_seq')::text,6,'0'),@payload,@p,@due,@zone,@u)", c, tx);
            cmd.Parameters.AddWithValue("id", id); cmd.Parameters.AddWithValue("payload", payload);
            cmd.Parameters.AddWithValue("p", (short)r.Priority); cmd.Parameters.AddWithValue("due", r.DueAt.UtcDateTime); cmd.Parameters.AddWithValue("zone", r.TimeZone); cmd.Parameters.AddWithValue("u", a.UserId);
            await cmd.ExecuteNonQueryAsync(ct);
            await using var channels = new NpgsqlCommand("INSERT INTO core.channel(task_id,kind) SELECT @id,unnest(ARRAY['WORK','CHAT','FINANCE','RESTRICTED']); INSERT INTO core.idempotency(actor_id,key,operation,request_hash,entity_id) VALUES(@u,@key,'task.create',@hash,@id)", c, tx);
            channels.Parameters.AddWithValue("id", id); channels.Parameters.AddWithValue("u", a.UserId); channels.Parameters.AddWithValue("key", r.IdempotencyKey); channels.Parameters.AddWithValue("hash", hash);
            await channels.ExecuteNonQueryAsync(ct);
            await DatabaseSession.Audit(c, tx, a, "task.created", id, ct);
            return await Get(c, tx, id, false, ct);
        }, ct);
    }
    public Task<TaskListItem> AssignAsync(Actor a, Guid id, AssignTaskRequest r, CancellationToken ct) => db.Run(a, async (c, tx) =>
    {
        if (!a.Manager || r.Members.Length is < 1 or > 50 || r.Members.Any(x => x == Guid.Empty) || r.Members.Distinct().Count()!=r.Members.Length) throw new ApiFailure(400, "invalid_members");
        var lead=r.LeadUserId??r.Members[0];if(!r.Members.Contains(lead))throw new ApiFailure(400,"lead_must_be_member");
        var current = await Get(c, tx, id, true, ct);
        await RequireOwner(c, tx, a, id, ct);
        if (current.Revision != r.ExpectedRevision || current.Phase != TaskPhase.Draft) throw new ApiFailure(409, "revision_or_phase_conflict");
        await using (var valid=new NpgsqlCommand("SELECT auth.active_users(@ids)",c,tx))
        {valid.Parameters.AddWithValue("ids",r.Members);if((int)(await valid.ExecuteScalarAsync(ct))! !=r.Members.Length)throw new ApiFailure(400,"inactive_or_unknown_member");}
        foreach (var user in r.Members)
        {
            await using var m = new NpgsqlCommand("INSERT INTO core.task_member(task_id,person_id,chat,owner_id,lead) VALUES(@id,@u,true,@owner,@lead)", c, tx);
            m.Parameters.AddWithValue("id", id); m.Parameters.AddWithValue("u", user);m.Parameters.AddWithValue("owner",a.UserId);m.Parameters.AddWithValue("lead",user==lead); await m.ExecuteNonQueryAsync(ct);
        }
        await using var cmd = new NpgsqlCommand("UPDATE core.task SET phase='assigned',assigned_at=now(),revision=revision+1,changed_at=now() WHERE id=@id", c, tx);
        cmd.Parameters.AddWithValue("id", id); await cmd.ExecuteNonQueryAsync(ct);
        await History(c, tx, a, current, TaskPhase.Assigned, null, ct);
        return await Get(c, tx, id, false, ct);
    }, ct);
    public Task<TaskListItem> AcknowledgeAsync(Actor a, Guid id, long revision, CancellationToken ct) => db.Run(a, async (c, tx) =>
    {
        var current = await Get(c, tx, id, true, ct);
        if (current.Revision != revision || current.Phase is not (TaskPhase.Assigned or TaskPhase.Active)) throw new ApiFailure(409, "revision_or_phase_conflict");
        await using var cmd = new NpgsqlCommand("UPDATE core.task_member SET acknowledged_at=now() WHERE task_id=@id AND person_id=@u AND removed_at IS NULL AND acknowledged_at IS NULL RETURNING person_id", c, tx);
        cmd.Parameters.AddWithValue("id", id); cmd.Parameters.AddWithValue("u", a.UserId);
        if (await cmd.ExecuteScalarAsync(ct) is null) throw new ApiFailure(409, "not_member_or_already_acknowledged");
        await using var update = new NpgsqlCommand("UPDATE core.task SET phase='active',revision=revision+1,changed_at=now() WHERE id=@id", c, tx);
        update.Parameters.AddWithValue("id", id); await update.ExecuteNonQueryAsync(ct);
        await History(c, tx, a, current, TaskPhase.Active, null, ct);
        return await Get(c, tx, id, false, ct);
    }, ct);
    public Task<TaskListItem> TransitionAsync(Actor a, Guid id, TransitionRequest r, CancellationToken ct) => db.Run(a, async (c, tx) =>
    {
        var reason = r.EncryptedReason is null ? null : TaskRules.Decode(r.EncryptedReason);
        if(reason is not null)WorkActions.RequireProof(r.Epoch,r.IdempotencyKey);
        if(r.IdempotencyKey.HasValue&&await DomainIdempotency.Replay(c,tx,a,r.IdempotencyKey.Value,id,"task.transition",SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new{id,r})),ct))return await Get(c,tx,id,false,ct);
        var current = await Get(c, tx, id, true, ct);
        var owner = await IsOwner(c, tx, a, id, ct);
        if(current.Phase==TaskPhase.Active&&r.Phase==TaskPhase.Review&&!owner){await using var lead=new NpgsqlCommand("SELECT 1 FROM core.task_member WHERE task_id=@id AND person_id=@u AND lead AND removed_at IS NULL",c,tx);lead.Parameters.AddWithValue("id",id);lead.Parameters.AddWithValue("u",a.UserId);if(await lead.ExecuteScalarAsync(ct) is null)throw new ApiFailure(403,"lead_or_owner_required");}
        if(current.Phase==TaskPhase.Assigned&&r.Phase==TaskPhase.Active)throw new ApiFailure(409,"explicit_receipt_required");
        if (current.Revision != r.ExpectedRevision || !TaskRules.CanTransition(current.Phase, r.Phase, owner)) throw new ApiFailure(409, "invalid_transition");
        if ((r.Phase==TaskPhase.Cancelled || current.Phase is TaskPhase.Review or TaskPhase.Closed && r.Phase==TaskPhase.Active) && reason is null) throw new ApiFailure(400,"reason_required");
        Guid? packet=reason is null?null:await WorkActions.Packet(c,tx,id,r.IdempotencyKey!.Value,r.Epoch!.Value,reason,ct);
        await using var cmd = new NpgsqlCommand("UPDATE core.task SET phase=@phase::core.task_phase,revision=revision+1,changed_at=now(),closed_at=CASE WHEN @phase='closed' THEN now() ELSE NULL END WHERE id=@id", c, tx);
        cmd.Parameters.AddWithValue("phase", r.Phase.ToString().ToLowerInvariant()); cmd.Parameters.AddWithValue("id", id); await cmd.ExecuteNonQueryAsync(ct);
        await History(c, tx, a, current, r.Phase, reason, ct,reason is null?null:r.IdempotencyKey,reason is null?null:r.Epoch,packet);
        return await Get(c, tx, id, false, ct);
    }, ct);
    public Task<object> AppendAsync(Actor a, Guid id, AppendPacketRequest r, CancellationToken ct)
    {
        if (r.Channel is not ("WORK" or "CHAT" or "FINANCE" or "RESTRICTED") || r.Kind != "application" || r.Epoch<0 || !Guid.TryParse(r.IdempotencyKey,out var key) || key==Guid.Empty) throw new ApiFailure(400,"invalid_packet");
        var bytes = TaskRules.Decode(r.CiphertextBase64);
        var hash = SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(r));
        return db.Run<object>(a, async (c, tx) =>
        {
            await Get(c, tx, id, false, ct);
            await using(var permission=new NpgsqlCommand("SELECT d.can_write FROM core.channel c JOIN core.channel_device d ON d.task_id=c.task_id AND d.channel=c.kind WHERE c.task_id=@id AND c.kind=@channel AND d.device_id=auth.device_id() AND d.removed_at IS NULL",c,tx)){permission.Parameters.AddWithValue("id",id);permission.Parameters.AddWithValue("channel",r.Channel);var mayWrite=await permission.ExecuteScalarAsync(ct);if(mayWrite is null)throw new ApiFailure(404,"channel_not_found");if(mayWrite is false)throw new ApiFailure(403,"channel_read_only");}
            await using var channel = new NpgsqlCommand("SELECT epoch,frozen,next_sequence FROM core.channel WHERE task_id=@id AND kind=@channel FOR UPDATE",c,tx);
            channel.Parameters.AddWithValue("id",id); channel.Parameters.AddWithValue("channel",r.Channel);
            await using var rd = await channel.ExecuteReaderAsync(ct);
            if (!await rd.ReadAsync(ct)) throw new ApiFailure(404,"channel_not_found");
            var epoch=rd.GetInt64(0); var frozen=rd.GetBoolean(1); var seq=rd.GetInt64(2); await rd.DisposeAsync();
            await using var old = new NpgsqlCommand("SELECT id,sequence_no,payload_hash,sender_device FROM core.packet WHERE idempotency_key=@key",c,tx);
            old.Parameters.AddWithValue("key",key);
            await using var previous=await old.ExecuteReaderAsync(ct);
            if(await previous.ReadAsync(ct))
            {
                if(previous.GetGuid(3)!=a.DeviceId || previous.IsDBNull(2) || !CryptographicOperations.FixedTimeEquals(previous.GetFieldValue<byte[]>(2),hash)) throw new ApiFailure(409,"idempotency_conflict");
                return new { id=previous.GetGuid(0),sequence=previous.GetInt64(1) };
            }
            await previous.DisposeAsync();
            if(frozen || epoch!=r.Epoch) throw new ApiFailure(409,"channel_frozen_or_stale_epoch");
            var packet=Guid.CreateVersion7();
            await using var cmd=new NpgsqlCommand("INSERT INTO core.packet(id,task_id,channel,kind,epoch,sequence_no,sender_device,sealed_payload,idempotency_key,payload_hash) VALUES(@p,@id,@ch,@kind,@epoch,@seq,@d,@bytes,@key,@hash); UPDATE core.channel SET next_sequence=next_sequence+1 WHERE task_id=@id AND kind=@ch",c,tx);
            cmd.Parameters.AddWithValue("p",packet);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("ch",r.Channel);cmd.Parameters.AddWithValue("kind",r.Kind);cmd.Parameters.AddWithValue("epoch",epoch);cmd.Parameters.AddWithValue("seq",seq);cmd.Parameters.AddWithValue("d",a.DeviceId);cmd.Parameters.AddWithValue("bytes",bytes);cmd.Parameters.AddWithValue("key",key);cmd.Parameters.AddWithValue("hash",hash);
            await cmd.ExecuteNonQueryAsync(ct);
            await using(var outbox=new NpgsqlCommand("SELECT core.queue_packet(@id)",c,tx)){outbox.Parameters.AddWithValue("id",packet);await outbox.ExecuteScalarAsync(ct);}
            await DatabaseSession.Audit(c,tx,a,"packet.stored",id,ct);
            return new {id=packet,sequence=seq};
        },ct);
    }
    public Task<object> PacketsAsync(Actor a,Guid id,string channel,long after,int limit,CancellationToken ct)=>db.Run<object>(a,async(c,tx)=>
    {
        await Get(c,tx,id,false,ct);
        await using var cmd=new NpgsqlCommand("SELECT id,epoch,sequence_no,sealed_payload,idempotency_key,sender_device,created_at FROM core.packet WHERE task_id=@id AND channel=@ch AND sequence_no>@after ORDER BY sequence_no LIMIT @limit",c,tx);
        cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("ch",channel);cmd.Parameters.AddWithValue("after",after);cmd.Parameters.AddWithValue("limit",limit);
        await using var rd=await cmd.ExecuteReaderAsync(ct);var rows=new List<object>();while(await rd.ReadAsync(ct)) rows.Add(new{id=rd.GetGuid(0),epoch=rd.GetInt64(1),sequence=rd.GetInt64(2),ciphertextBase64=Convert.ToBase64String(rd.GetFieldValue<byte[]>(3)),messageId=rd.GetGuid(4),senderDevice=rd.GetGuid(5),createdAt=rd.GetDateTime(6)});return new{items=rows};
    },ct);
    public Task<object> DashboardAsync(Actor a,CancellationToken ct)=>db.Run<object>(a,async(c,tx)=>
    {
        await using var cmd=new NpgsqlCommand("SELECT count(*) FILTER(WHERE phase='active'),count(*) FILTER(WHERE (due_at AT TIME ZONE 'Asia/Damascus')::date=(now() AT TIME ZONE 'Asia/Damascus')::date AND phase NOT IN ('closed','cancelled')),count(*) FILTER(WHERE due_at<now() AND phase NOT IN ('closed','cancelled')),count(*) FILTER(WHERE phase IN('assigned','active') AND EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=core.task.id AND m.removed_at IS NULL AND m.acknowledged_at IS NULL)),count(*) FILTER(WHERE phase='review'),(SELECT count(*) FROM core.obstacle WHERE resolved_at IS NULL AND severity>=3) FROM core.task",c,tx);
        await using var rd=await cmd.ExecuteReaderAsync(ct);await rd.ReadAsync(ct);return new{active=rd.GetInt64(0),dueToday=rd.GetInt64(1),overdue=rd.GetInt64(2),awaitingReceipt=rd.GetInt64(3),awaitingReview=rd.GetInt64(4),urgentObstacles=rd.GetInt64(5)};
    },ct);
    private static async Task<TaskListItem> Get(NpgsqlConnection c,NpgsqlTransaction t,Guid id,bool locked,CancellationToken ct)
    {
        await using var cmd=new NpgsqlCommand("SELECT id,public_reference,phase::text,priority,due_at,revision,owner_id FROM core.task WHERE id=@id"+(locked?" FOR UPDATE":""),c,t);cmd.Parameters.AddWithValue("id",id);await using var rd=await cmd.ExecuteReaderAsync(ct);if(!await rd.ReadAsync(ct))throw new ApiFailure(404,"task_not_found");return Read(rd);
    }
    private static async Task<bool> IsOwner(NpgsqlConnection c,NpgsqlTransaction tx,Actor a,Guid id,CancellationToken ct)
    {await using var cmd=new NpgsqlCommand("SELECT owner_id=@u FROM core.task WHERE id=@id",c,tx);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("id",id);return await cmd.ExecuteScalarAsync(ct) is true;}
    private static async Task RequireOwner(NpgsqlConnection c,NpgsqlTransaction tx,Actor a,Guid id,CancellationToken ct)
    {if(!await IsOwner(c,tx,a,id,ct))throw new ApiFailure(403,"owner_required");}
    private static async Task History(NpgsqlConnection c,NpgsqlTransaction tx,Actor a,TaskListItem old,TaskPhase to,byte[]? reason,CancellationToken ct,Guid? messageId = null,long? epoch = null,Guid? packetId = null)
    {
        await using var cmd=new NpgsqlCommand("INSERT INTO core.task_transition(task_id,actor_id,from_phase,to_phase,encrypted_reason,revision,message_id,epoch,packet_id) VALUES(@id,@u,@from::core.task_phase,@to::core.task_phase,@reason,@rev,@message,@epoch,@packet)",c,tx);
        cmd.Parameters.AddWithValue("message",NpgsqlDbType.Uuid,messageId??(object)DBNull.Value);cmd.Parameters.AddWithValue("epoch",NpgsqlDbType.Bigint,epoch??(object)DBNull.Value);cmd.Parameters.AddWithValue("packet",NpgsqlDbType.Uuid,packetId??(object)DBNull.Value);
        cmd.Parameters.AddWithValue("id",old.Id);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("from",old.Phase.ToString().ToLowerInvariant());cmd.Parameters.AddWithValue("to",to.ToString().ToLowerInvariant());cmd.Parameters.AddWithValue("reason",NpgsqlDbType.Bytea,reason??(object)DBNull.Value);cmd.Parameters.AddWithValue("rev",old.Revision+1);await cmd.ExecuteNonQueryAsync(ct);await DatabaseSession.Audit(c,tx,a,"task."+to.ToString().ToLowerInvariant(),old.Id,ct);
    }
    private static TaskListItem Read(NpgsqlDataReader r)=>new(r.GetGuid(0),r.GetString(1),Enum.Parse<TaskPhase>(r.GetString(2),true),(TaskPriority)r.GetInt16(3),new DateTimeOffset(DateTime.SpecifyKind(r.GetDateTime(4),DateTimeKind.Utc)),r.GetInt64(5),r.IsDBNull(6)?null:r.GetGuid(6));
    public Task<object> ContentAsync(Actor a,Guid id,CancellationToken ct)=>db.Run<object>(a,async(c,tx)=>{
        await using var cmd=new NpgsqlCommand("SELECT core.task_content(@id)",c,tx);cmd.Parameters.AddWithValue("id",id);var bytes=await cmd.ExecuteScalarAsync(ct) as byte[]??throw new ApiFailure(404,"content_not_found");return new{encryptedPayload=Convert.ToBase64String(bytes)};
    },ct);
    public Task<object> ChannelsAsync(Actor a,Guid id,CancellationToken ct)=>db.Run<object>(a,async(c,tx)=>{
        await Get(c,tx,id,false,ct);await using var cmd=new NpgsqlCommand("SELECT kind,epoch,frozen FROM core.channel WHERE task_id=@id ORDER BY kind",c,tx);cmd.Parameters.AddWithValue("id",id);await using var r=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await r.ReadAsync(ct))items.Add(new{kind=r.GetString(0),epoch=r.GetInt64(1),frozen=r.GetBoolean(2)});return new{items};
    },ct);
    public Task<object> CommitsAsync(Actor a,Guid id,string channel,long after,int limit,CancellationToken ct)=>db.Run<object>(a,async(c,tx)=>{
        if(channel is not("WORK" or "CHAT" or "FINANCE" or "RESTRICTED")||after<0||limit is <1 or >100)throw new ApiFailure(400,"invalid_cursor");
        await using var cmd=new NpgsqlCommand("SELECT id,base_epoch,sealed_commit,device_ids,writer_ids,created_by FROM core.membership_update WHERE task_id=@id AND channel=@ch AND base_epoch+1>@after ORDER BY base_epoch LIMIT @limit",c,tx);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("ch",channel);cmd.Parameters.AddWithValue("after",after);cmd.Parameters.AddWithValue("limit",limit);await using var r=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await r.ReadAsync(ct))items.Add(new{id=r.GetGuid(0),baseEpoch=r.GetInt64(1),epoch=r.GetInt64(1)+1,commit=Convert.ToBase64String(r.GetFieldValue<byte[]>(2)),devices=r.GetFieldValue<Guid[]>(3),writers=r.GetFieldValue<Guid[]>(4),senderDevice=r.GetGuid(5)});return new{items};
    },ct);
}
