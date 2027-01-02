using System.Security.Cryptography;
using System.Text.Json;
using Npgsql;
using NpgsqlTypes;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Operations;
public sealed record ReminderRequest(Guid Id,DateTimeOffset RunAt,string Kind);
public sealed record ObstacleRequest(Guid Id,string EncryptedDescription,int Severity,DateTimeOffset? FollowUpAt = null,long? Epoch = null,Guid? ResponsibleId = null);
public sealed record ResolveObstacleRequest(string EncryptedResolution,long ExpectedRevision,long? Epoch = null,Guid? IdempotencyKey = null);
public sealed record ExpenseRequest(Guid Id,string EncryptedDetails,long Epoch = 0);
public sealed record ExpenseStateRequest(string State,long ExpectedRevision,string? EncryptedReason = null,Guid? IdempotencyKey = null,long Epoch = 0);
public static class OperationEndpoints
{
    public static IEndpointRouteBuilder MapOperationEndpoints(this IEndpointRouteBuilder routes)
    {
        var g=routes.MapGroup("/api/v1/tasks/{taskId:guid}").RequireAuthorization();
        g.MapGet("/obstacles",async(Guid taskId,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.Obstacles(Actor.From(h.User),taskId,ct)));
        g.MapGet("/obstacles/{id:guid}/events",async(Guid taskId,Guid id,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.ObstacleEvents(Actor.From(h.User),taskId,id,ct)));
        g.MapPost("/obstacles",async(Guid taskId,ObstacleRequest q,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.AddObstacle(Actor.From(h.User),taskId,q,ct)));
        g.MapPost("/obstacles/{id:guid}/resolve",async(Guid taskId,Guid id,ResolveObstacleRequest q,HttpContext h,OperationRepository r,TaskManagement.Api.Features.Auth.PermissionService p,CancellationToken ct)=>{var a=Actor.From(h.User);await r.Resolve(a,taskId,id,q,ct,await p.Has(a,"task.edit",ct));return Results.NoContent();});
        g.MapGet("/expenses",async(Guid taskId,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.Expenses(Actor.From(h.User),taskId,ct)));
        g.MapGet("/expenses/{id:guid}/events",async(Guid taskId,Guid id,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.ExpenseEvents(Actor.From(h.User),taskId,id,ct)));
        g.MapPost("/expenses",async(Guid taskId,ExpenseRequest q,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.AddExpense(Actor.From(h.User),taskId,q,ct)));
        g.MapPost("/expenses/{id:guid}/state",async(Guid taskId,Guid id,ExpenseStateRequest q,HttpContext h,OperationRepository r,CancellationToken ct)=>{await r.ExpenseState(Actor.From(h.User),taskId,id,q,ct);return Results.NoContent();});
        routes.MapGet("/api/v1/notifications",async(long? after,bool? latest,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.Notifications(Actor.From(h.User),after??0,ct,latest==true))).RequireAuthorization();
        return routes;
    }
}
public sealed class OperationRepository(DatabaseSession db,TaskRepository tasks)
{
    private async Task Scope(Actor a,Guid id,CancellationToken ct)=>await tasks.GetAsync(a,id,ct);
    private static async Task Channel(NpgsqlConnection c,NpgsqlTransaction tx,Guid task,string channel,bool write,CancellationToken ct)
    {
        await using var cmd=new NpgsqlCommand("SELECT c.frozen,d.can_write FROM core.channel c JOIN core.channel_device d ON d.task_id=c.task_id AND d.channel=c.kind WHERE c.task_id=@id AND c.kind=@ch AND d.device_id=auth.device_id() AND d.removed_at IS NULL",c,tx);cmd.Parameters.AddWithValue("id",task);cmd.Parameters.AddWithValue("ch",channel);await using var rd=await cmd.ExecuteReaderAsync(ct);if(!await rd.ReadAsync(ct))throw new ApiFailure(404,"channel_not_found");if(write&&(rd.GetBoolean(0)||!rd.GetBoolean(1)))throw new ApiFailure(409,"channel_frozen_or_read_only");
    }
    private static async Task<bool> Idempotent(NpgsqlConnection c,NpgsqlTransaction tx,Actor a,Guid key,Guid entity,string operation,byte[] hash,CancellationToken ct)
    {
        return await DomainIdempotency.Replay(c,tx,a,key,entity,operation,hash,ct);
    }
    public async Task<object> AddReminder(Actor a,Guid task,ReminderRequest q,CancellationToken ct)
    {
        await Scope(a,task,ct);if(q.RunAt<=DateTimeOffset.UtcNow||q.Kind is not("scheduled" or "due" or "unacknowledged" or "obstacle" or "review" or "expense" or "escalation"))throw new ApiFailure(400,"invalid_reminder");
        return await db.Run<object>(a,async(c,tx)=>{if(!await Idempotent(c,tx,a,q.Id,q.Id,"reminder.create",SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new{task,q})),ct))
        {await using var cmd=new NpgsqlCommand("INSERT INTO jobs.reminder(id,task_id,recipient_id,kind,run_at) VALUES(@id,@task,@u,@kind,@run)",c,tx);cmd.Parameters.AddWithValue("id",q.Id);cmd.Parameters.AddWithValue("task",task);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("kind",q.Kind);cmd.Parameters.AddWithValue("run",q.RunAt.UtcDateTime);await cmd.ExecuteNonQueryAsync(ct);await DatabaseSession.Audit(c,tx,a,"reminder.created",task,ct);}return new{id=q.Id};},ct);
    }
    public async Task<object> Reminders(Actor a,Guid task,CancellationToken ct)
    {
        await Scope(a,task,ct);return await db.Run<object>(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("SELECT id,kind,run_at,completed_at,cancelled_at FROM jobs.reminder WHERE task_id=@task ORDER BY run_at,id LIMIT 100",c,tx);cmd.Parameters.AddWithValue("task",task);await using var rd=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await rd.ReadAsync(ct))items.Add(new{id=rd.GetGuid(0),kind=rd.GetString(1),runAt=rd.GetDateTime(2),completed=!rd.IsDBNull(3),cancelled=!rd.IsDBNull(4)});return new{items};},ct);
    }
    public async Task CancelReminder(Actor a,Guid task,Guid id,CancellationToken ct)
    {
        await Scope(a,task,ct);await db.Run(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("UPDATE jobs.reminder SET cancelled_at=now() WHERE id=@id AND task_id=@task AND completed_at IS NULL AND cancelled_at IS NULL",c,tx);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("task",task);if(await cmd.ExecuteNonQueryAsync(ct)!=1)throw new ApiFailure(404,"reminder_not_found");await DatabaseSession.Audit(c,tx,a,"reminder.cancelled",task,ct);return true;},ct);
    }
    public async Task<object> AddObstacle(Actor a,Guid task,ObstacleRequest q,CancellationToken ct)
    {
        await Scope(a,task,ct);if(q.Severity is <1 or >4)throw new ApiFailure(400,"invalid_obstacle");WorkActions.RequireProof(q.Epoch,q.Id);var bytes=TaskRules.Decode(q.EncryptedDescription);var responsible=q.ResponsibleId??a.UserId;
        return await db.Run<object>(a,async(c,tx)=>{if(!await Idempotent(c,tx,a,q.Id,q.Id,"obstacle.create",SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new{task,q})),ct)){if(q.FollowUpAt<=DateTimeOffset.UtcNow)throw new ApiFailure(400,"invalid_obstacle");await Channel(c,tx,task,"WORK",true,ct);await using var eligible=new NpgsqlCommand("SELECT core.work_responsible(@task,@person)",c,tx);eligible.Parameters.AddWithValue("task",task);eligible.Parameters.AddWithValue("person",responsible);if(await eligible.ExecuteScalarAsync(ct) is not true)throw new ApiFailure(400,"invalid_responsible_member");var packet=await WorkActions.Packet(c,tx,task,q.Id,q.Epoch!.Value,bytes,ct);await using var cmd=new NpgsqlCommand("INSERT INTO core.obstacle(id,task_id,created_by,severity,sealed_description,follow_up_at,responsible_id,description_epoch,description_packet_id) VALUES(@id,@task,@u,@severity,@bytes,@follow,@responsible,@epoch,@packet)",c,tx);cmd.Parameters.AddWithValue("id",q.Id);cmd.Parameters.AddWithValue("task",task);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("severity",(short)q.Severity);cmd.Parameters.AddWithValue("bytes",bytes);cmd.Parameters.AddWithValue("follow",NpgsqlDbType.TimestampTz,q.FollowUpAt?.UtcDateTime??(object)DBNull.Value);cmd.Parameters.AddWithValue("responsible",responsible);cmd.Parameters.AddWithValue("epoch",q.Epoch.Value);cmd.Parameters.AddWithValue("packet",packet);await cmd.ExecuteNonQueryAsync(ct);await DatabaseSession.Audit(c,tx,a,"obstacle.created",task,ct);}return new{id=q.Id};},ct);
    }
    public async Task<object> Obstacles(Actor a,Guid task,CancellationToken ct)
    {
        await Scope(a,task,ct);return await db.Run<object>(a,async(c,tx)=>{await Channel(c,tx,task,"WORK",false,ct);await using var cmd=new NpgsqlCommand("SELECT id,severity,sealed_description,sealed_resolution,revision,resolved_at,follow_up_at,responsible_id,created_by,description_epoch,description_packet_id,resolution_message_id,resolution_epoch,resolution_packet_id FROM core.obstacle WHERE task_id=@task ORDER BY created_at,id LIMIT 100",c,tx);cmd.Parameters.AddWithValue("task",task);await using var rd=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await rd.ReadAsync(ct))items.Add(new{id=rd.GetGuid(0),severity=rd.GetInt16(1),encryptedDescription=Convert.ToBase64String(rd.GetFieldValue<byte[]>(2)),encryptedResolution=rd.IsDBNull(3)?null:Convert.ToBase64String(rd.GetFieldValue<byte[]>(3)),revision=rd.GetInt64(4),resolved=!rd.IsDBNull(5),followUpAt=rd.IsDBNull(6)?(DateTime?)null:rd.GetDateTime(6),responsibleId=rd.IsDBNull(7)?(Guid?)null:rd.GetGuid(7),createdBy=rd.GetGuid(8),messageId=rd.GetGuid(0),epoch=rd.IsDBNull(9)?(long?)null:rd.GetInt64(9),packetId=rd.IsDBNull(10)?(Guid?)null:rd.GetGuid(10),resolutionMessageId=rd.IsDBNull(11)?(Guid?)null:rd.GetGuid(11),resolutionEpoch=rd.IsDBNull(12)?(long?)null:rd.GetInt64(12),resolutionPacketId=rd.IsDBNull(13)?(Guid?)null:rd.GetGuid(13)});return new{items};},ct);
    }
    public async Task Resolve(Actor a,Guid task,Guid id,ResolveObstacleRequest q,CancellationToken ct,bool mayManage = false)
    {
        await Scope(a,task,ct);WorkActions.RequireProof(q.Epoch,q.IdempotencyKey);var bytes=TaskRules.Decode(q.EncryptedResolution);await db.Run(a,async(c,tx)=>{if(await DomainIdempotency.Replay(c,tx,a,q.IdempotencyKey!.Value,id,"obstacle.resolve",SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new{task,id,q})),ct))return true;await Channel(c,tx,task,"WORK",true,ct);var packet=await WorkActions.Packet(c,tx,task,q.IdempotencyKey.Value,q.Epoch!.Value,bytes,ct);await using var cmd=new NpgsqlCommand("UPDATE core.obstacle SET sealed_resolution=@bytes,resolved_at=now(),revision=revision+1,resolution_message_id=@message,resolution_epoch=@epoch,resolution_packet_id=@packet WHERE id=@id AND task_id=@task AND revision=@rev AND resolved_at IS NULL AND (created_by=@u OR responsible_id=@u OR @manager) RETURNING revision",c,tx);cmd.Parameters.AddWithValue("bytes",bytes);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("task",task);cmd.Parameters.AddWithValue("rev",q.ExpectedRevision);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("manager",a.Manager&&mayManage);cmd.Parameters.AddWithValue("message",q.IdempotencyKey.Value);cmd.Parameters.AddWithValue("epoch",q.Epoch.Value);cmd.Parameters.AddWithValue("packet",packet);var revision=await cmd.ExecuteScalarAsync(ct) as long? ??throw new ApiFailure(409,"obstacle_revision_or_permission_conflict");await using var history=new NpgsqlCommand("INSERT INTO core.obstacle_event(id,obstacle_id,task_id,actor_id,sealed_resolution,revision,message_id,epoch,packet_id) VALUES(@message,@id,@task,@u,@bytes,@revision,@message,@epoch,@packet)",c,tx);history.Parameters.AddWithValue("message",q.IdempotencyKey.Value);history.Parameters.AddWithValue("id",id);history.Parameters.AddWithValue("task",task);history.Parameters.AddWithValue("u",a.UserId);history.Parameters.AddWithValue("bytes",bytes);history.Parameters.AddWithValue("revision",revision);history.Parameters.AddWithValue("epoch",q.Epoch.Value);history.Parameters.AddWithValue("packet",packet);await history.ExecuteNonQueryAsync(ct);await DatabaseSession.Audit(c,tx,a,"obstacle.resolved",task,ct);return true;},ct);
    }
    public Task<object> ObstacleEvents(Actor a,Guid task,Guid id,CancellationToken ct)=>db.Run<object>(a,async(c,tx)=>{await Channel(c,tx,task,"WORK",false,ct);await using var cmd=new NpgsqlCommand("SELECT id,actor_id,sealed_resolution,revision,message_id,epoch,packet_id,created_at FROM core.obstacle_event WHERE obstacle_id=@id AND task_id=@task ORDER BY revision LIMIT 100",c,tx);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("task",task);await using var r=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await r.ReadAsync(ct))items.Add(new{id=r.GetGuid(0),actorId=r.GetGuid(1),encryptedResolution=Convert.ToBase64String(r.GetFieldValue<byte[]>(2)),revision=r.GetInt64(3),messageId=r.GetGuid(4),epoch=r.GetInt64(5),packetId=r.GetGuid(6),createdAt=r.GetDateTime(7)});return new{items};},ct);
    public async Task<object> AddExpense(Actor a,Guid task,ExpenseRequest q,CancellationToken ct)
    {
        await Scope(a,task,ct);var bytes=TaskRules.Decode(q.EncryptedDetails);return await db.Run<object>(a,async(c,tx)=>{if(!await Idempotent(c,tx,a,q.Id,q.Id,"expense.create",SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new{task,q})),ct)){await Channel(c,tx,task,"FINANCE",true,ct);await FinancePacket(c,tx,task,q.Id,q.Epoch,bytes,false,ct);await using var cmd=new NpgsqlCommand("INSERT INTO core.expense(id,task_id,submitted_by,sealed_details) VALUES(@id,@task,@u,@bytes)",c,tx);cmd.Parameters.AddWithValue("id",q.Id);cmd.Parameters.AddWithValue("task",task);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("bytes",bytes);await cmd.ExecuteNonQueryAsync(ct);await DatabaseSession.Audit(c,tx,a,"expense.created",task,ct);}return new{id=q.Id};},ct);
    }
    public async Task<object> Expenses(Actor a,Guid task,CancellationToken ct)
    {
        await Scope(a,task,ct);return await db.Run<object>(a,async(c,tx)=>{await Channel(c,tx,task,"FINANCE",false,ct);await using var cmd=new NpgsqlCommand("SELECT id,sealed_details,state,revision,submitted_by FROM core.expense WHERE task_id=@task ORDER BY created_at,id LIMIT 100",c,tx);cmd.Parameters.AddWithValue("task",task);await using var rd=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await rd.ReadAsync(ct))items.Add(new{id=rd.GetGuid(0),encryptedDetails=Convert.ToBase64String(rd.GetFieldValue<byte[]>(1)),state=rd.GetString(2),revision=rd.GetInt64(3),submittedBy=rd.GetGuid(4)});return new{items};},ct);
    }
    public async Task ExpenseState(Actor a,Guid task,Guid id,ExpenseStateRequest q,CancellationToken ct)
    {
        await Scope(a,task,ct);var reason=q.EncryptedReason is null?null:TaskRules.Decode(q.EncryptedReason);
        if(q.IdempotencyKey.HasValue&&reason is null)throw new ApiFailure(400,"encrypted_decision_required");
        await db.Run(a,async(c,tx)=>{await Channel(c,tx,task,"FINANCE",false,ct);var eventId=q.IdempotencyKey??Guid.CreateVersion7();if(q.IdempotencyKey.HasValue&&await Idempotent(c,tx,a,eventId,id,"expense.state",SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new{task,id,q})),ct))return true;await using var get=new NpgsqlCommand("SELECT state,submitted_by,revision FROM core.expense WHERE id=@id AND task_id=@task FOR UPDATE",c,tx);get.Parameters.AddWithValue("id",id);get.Parameters.AddWithValue("task",task);await using var rd=await get.ExecuteReaderAsync(ct);if(!await rd.ReadAsync(ct))throw new ApiFailure(404,"expense_not_found");var from=rd.GetString(0);var submitter=rd.GetGuid(1);var rev=rd.GetInt64(2);await rd.DisposeAsync();
            await using var permission=new NpgsqlCommand("SELECT EXISTS(SELECT 1 FROM core.task t WHERE t.id=@task AND t.owner_id=@u) OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=@task AND m.person_id=@u AND m.money_access='approve' AND m.removed_at IS NULL)",c,tx);permission.Parameters.AddWithValue("task",task);permission.Parameters.AddWithValue("u",a.UserId);var mayApprove=a.Manager&&await permission.ExecuteScalarAsync(ct) is true;
            var allowed=(from,q.State) switch{("draft","submitted")=>submitter==a.UserId,("submitted","approved" or "rejected")=>mayApprove&&submitter!=a.UserId,("approved","paid")=>mayApprove&&submitter!=a.UserId,("draft","cancelled")=>submitter==a.UserId,("approved" or "paid","cancelled")=>mayApprove&&submitter!=a.UserId&&reason is not null,_=>false};
            if(!allowed)throw new ApiFailure(403,"expense_transition_forbidden");if(rev!=q.ExpectedRevision)throw new ApiFailure(409,"expense_revision_conflict");if(q.State is "rejected" or "cancelled" &&reason is null)throw new ApiFailure(400,"reason_required");
            if(reason is not null)await FinancePacket(c,tx,task,eventId,q.Epoch,reason,mayApprove,ct);
            else {await Channel(c,tx,task,"FINANCE",true,ct);await using var epoch=new NpgsqlCommand("SELECT epoch FROM core.channel WHERE task_id=@task AND kind='FINANCE' FOR UPDATE",c,tx);epoch.Parameters.AddWithValue("task",task);if((long)(await epoch.ExecuteScalarAsync(ct))! !=q.Epoch)throw new ApiFailure(409,"channel_frozen_or_stale_epoch");}
            await using var cmd=new NpgsqlCommand("UPDATE core.expense SET state=@state,revision=revision+1,approved_by=CASE WHEN @state='approved' THEN @u ELSE approved_by END WHERE id=@id; INSERT INTO core.expense_event(id,expense_id,actor_id,from_state,to_state,sealed_reason,revision) VALUES(@event,@id,@u,@from,@state,@reason,@rev)",c,tx);cmd.Parameters.AddWithValue("state",q.State);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("event",eventId);cmd.Parameters.AddWithValue("from",from);cmd.Parameters.AddWithValue("reason",NpgsqlDbType.Bytea,reason??(object)DBNull.Value);cmd.Parameters.AddWithValue("rev",rev+1);await cmd.ExecuteNonQueryAsync(ct);await DatabaseSession.Audit(c,tx,a,"expense."+q.State,task,ct);return true;},ct);
    }
    public Task<object> Notifications(Actor a,long after,CancellationToken ct,bool latest=false)
    {
        // latest=true returns the newest window (newest first) for the notification centre; otherwise pages forward from a cursor.
        if(after<0||latest&&after>0)throw new ApiFailure(400,"invalid_cursor");return db.Run<object>(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand(latest?"SELECT id,task_id,created_at FROM jobs.outbox ORDER BY id DESC LIMIT 50":"SELECT id,task_id,created_at FROM jobs.outbox WHERE id>@after ORDER BY id LIMIT 100",c,tx);cmd.Parameters.AddWithValue("after",after);await using var rd=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await rd.ReadAsync(ct))items.Add(new{id=rd.GetInt64(0),taskId=rd.IsDBNull(1)?(Guid?)null:rd.GetGuid(1),createdAt=rd.GetDateTime(2),message="لديك تحديث جديد"});return new{items};},ct);
    }
    private static async Task FinancePacket(NpgsqlConnection c,NpgsqlTransaction tx,Guid task,Guid key,long epoch,byte[] bytes,bool decision,CancellationToken ct)
    {
        await using var cmd=new NpgsqlCommand("SELECT core.finance_packet(@task,@key,@epoch,@bytes,@decision)",c,tx);cmd.Parameters.AddWithValue("task",task);cmd.Parameters.AddWithValue("key",key);cmd.Parameters.AddWithValue("epoch",epoch);cmd.Parameters.AddWithValue("bytes",bytes);cmd.Parameters.AddWithValue("decision",decision);await cmd.ExecuteScalarAsync(ct);
    }
    public Task<object> ExpenseEvents(Actor a,Guid task,Guid id,CancellationToken ct)=>db.Run<object>(a,async(c,tx)=>{
        await Channel(c,tx,task,"FINANCE",false,ct);await using var cmd=new NpgsqlCommand("SELECT e.id,e.actor_id,e.from_state,e.to_state,e.sealed_reason,e.revision,e.created_at FROM core.expense_event e JOIN core.expense x ON x.id=e.expense_id WHERE x.id=@id AND x.task_id=@task ORDER BY e.revision LIMIT 100",c,tx);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("task",task);await using var r=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await r.ReadAsync(ct))items.Add(new{id=r.GetGuid(0),actorId=r.GetGuid(1),fromState=r.GetString(2),toState=r.GetString(3),encryptedReason=r.IsDBNull(4)?null:Convert.ToBase64String(r.GetFieldValue<byte[]>(4)),revision=r.GetInt64(5),createdAt=r.GetDateTime(6)});return new{items};
    },ct);
}
