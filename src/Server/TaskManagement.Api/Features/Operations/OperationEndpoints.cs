using System.Security.Cryptography;
using System.Text.Json;
using Npgsql;
using NpgsqlTypes;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Operations;
public sealed record ReminderRequest(Guid Id,DateTimeOffset RunAt,string Kind);
public sealed record ObstacleRequest(Guid Id,string EncryptedDescription,int Severity,DateTimeOffset? FollowUpAt = null);
public sealed record ResolveObstacleRequest(string EncryptedResolution,long ExpectedRevision);
public sealed record ExpenseRequest(Guid Id,string EncryptedDetails);
public sealed record ExpenseStateRequest(string State,long ExpectedRevision,string? EncryptedReason = null);
public static class OperationEndpoints
{
    public static IEndpointRouteBuilder MapOperationEndpoints(this IEndpointRouteBuilder routes)
    {
        var g=routes.MapGroup("/api/v1/tasks/{taskId:guid}").RequireAuthorization();
        g.MapGet("/reminders",async(Guid taskId,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.Reminders(Actor.From(h.User),taskId,ct)));
        g.MapPost("/reminders",async(Guid taskId,ReminderRequest q,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.AddReminder(Actor.From(h.User),taskId,q,ct)));
        g.MapDelete("/reminders/{id:guid}",async(Guid taskId,Guid id,HttpContext h,OperationRepository r,CancellationToken ct)=>{await r.CancelReminder(Actor.From(h.User),taskId,id,ct);return Results.NoContent();});
        g.MapGet("/obstacles",async(Guid taskId,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.Obstacles(Actor.From(h.User),taskId,ct)));
        g.MapPost("/obstacles",async(Guid taskId,ObstacleRequest q,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.AddObstacle(Actor.From(h.User),taskId,q,ct)));
        g.MapPost("/obstacles/{id:guid}/resolve",async(Guid taskId,Guid id,ResolveObstacleRequest q,HttpContext h,OperationRepository r,CancellationToken ct)=>{await r.Resolve(Actor.From(h.User),taskId,id,q,ct);return Results.NoContent();});
        g.MapGet("/expenses",async(Guid taskId,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.Expenses(Actor.From(h.User),taskId,ct)));
        g.MapPost("/expenses",async(Guid taskId,ExpenseRequest q,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.AddExpense(Actor.From(h.User),taskId,q,ct)));
        g.MapPost("/expenses/{id:guid}/state",async(Guid taskId,Guid id,ExpenseStateRequest q,HttpContext h,OperationRepository r,CancellationToken ct)=>{await r.ExpenseState(Actor.From(h.User),taskId,id,q,ct);return Results.NoContent();});
        routes.MapGet("/api/v1/notifications",async(long? after,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.Notifications(Actor.From(h.User),after??0,ct))).RequireAuthorization();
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
        if(key==Guid.Empty)throw new ApiFailure(400,"invalid_id");
        await using(var l=new NpgsqlCommand("SELECT pg_advisory_xact_lock(hashtextextended(@key,0))",c,tx)){l.Parameters.AddWithValue("key",$"{a.UserId}:{key}");await l.ExecuteScalarAsync(ct);}
        await using(var old=new NpgsqlCommand("SELECT operation,request_hash,entity_id FROM core.idempotency WHERE actor_id=@u AND key=@key",c,tx)){old.Parameters.AddWithValue("u",a.UserId);old.Parameters.AddWithValue("key",key);await using var rd=await old.ExecuteReaderAsync(ct);if(await rd.ReadAsync(ct)){if(rd.GetString(0)!=operation||rd.GetGuid(2)!=entity||!CryptographicOperations.FixedTimeEquals(rd.GetFieldValue<byte[]>(1),hash))throw new ApiFailure(409,"idempotency_conflict");return true;}}
        await using var cmd=new NpgsqlCommand("INSERT INTO core.idempotency(actor_id,key,operation,request_hash,entity_id) VALUES(@u,@key,@op,@hash,@id)",c,tx);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("key",key);cmd.Parameters.AddWithValue("op",operation);cmd.Parameters.AddWithValue("hash",hash);cmd.Parameters.AddWithValue("id",entity);await cmd.ExecuteNonQueryAsync(ct);return false;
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
        await Scope(a,task,ct);if(q.Severity is <1 or >4)throw new ApiFailure(400,"invalid_severity");var bytes=TaskRules.Decode(q.EncryptedDescription);
        return await db.Run<object>(a,async(c,tx)=>{await Channel(c,tx,task,"WORK",true,ct);if(!await Idempotent(c,tx,a,q.Id,q.Id,"obstacle.create",SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new{task,q})),ct)){await using var cmd=new NpgsqlCommand("INSERT INTO core.obstacle(id,task_id,created_by,severity,sealed_description,follow_up_at) VALUES(@id,@task,@u,@severity,@bytes,@follow)",c,tx);cmd.Parameters.AddWithValue("id",q.Id);cmd.Parameters.AddWithValue("task",task);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("severity",(short)q.Severity);cmd.Parameters.AddWithValue("bytes",bytes);cmd.Parameters.AddWithValue("follow",NpgsqlDbType.TimestampTz,q.FollowUpAt?.UtcDateTime??(object)DBNull.Value);await cmd.ExecuteNonQueryAsync(ct);await DatabaseSession.Audit(c,tx,a,"obstacle.created",task,ct);}return new{id=q.Id};},ct);
    }
    public async Task<object> Obstacles(Actor a,Guid task,CancellationToken ct)
    {
        await Scope(a,task,ct);return await db.Run<object>(a,async(c,tx)=>{await Channel(c,tx,task,"WORK",false,ct);await using var cmd=new NpgsqlCommand("SELECT id,severity,sealed_description,sealed_resolution,revision,resolved_at FROM core.obstacle WHERE task_id=@task ORDER BY created_at,id LIMIT 100",c,tx);cmd.Parameters.AddWithValue("task",task);await using var rd=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await rd.ReadAsync(ct))items.Add(new{id=rd.GetGuid(0),severity=rd.GetInt16(1),encryptedDescription=Convert.ToBase64String(rd.GetFieldValue<byte[]>(2)),encryptedResolution=rd.IsDBNull(3)?null:Convert.ToBase64String(rd.GetFieldValue<byte[]>(3)),revision=rd.GetInt64(4),resolved=!rd.IsDBNull(5)});return new{items};},ct);
    }
    public async Task Resolve(Actor a,Guid task,Guid id,ResolveObstacleRequest q,CancellationToken ct)
    {
        await Scope(a,task,ct);var bytes=TaskRules.Decode(q.EncryptedResolution);await db.Run(a,async(c,tx)=>{await Channel(c,tx,task,"WORK",true,ct);await using var cmd=new NpgsqlCommand("UPDATE core.obstacle SET sealed_resolution=@bytes,resolved_at=now(),revision=revision+1 WHERE id=@id AND task_id=@task AND revision=@rev AND resolved_at IS NULL AND (created_by=@u OR @manager)",c,tx);cmd.Parameters.AddWithValue("bytes",bytes);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("task",task);cmd.Parameters.AddWithValue("rev",q.ExpectedRevision);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("manager",a.Manager);if(await cmd.ExecuteNonQueryAsync(ct)!=1)throw new ApiFailure(409,"obstacle_revision_or_permission_conflict");await DatabaseSession.Audit(c,tx,a,"obstacle.resolved",task,ct);return true;},ct);
    }
    public async Task<object> AddExpense(Actor a,Guid task,ExpenseRequest q,CancellationToken ct)
    {
        await Scope(a,task,ct);var bytes=TaskRules.Decode(q.EncryptedDetails);return await db.Run<object>(a,async(c,tx)=>{await Channel(c,tx,task,"FINANCE",true,ct);if(!await Idempotent(c,tx,a,q.Id,q.Id,"expense.create",SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new{task,q})),ct)){await using var cmd=new NpgsqlCommand("INSERT INTO core.expense(id,task_id,submitted_by,sealed_details) VALUES(@id,@task,@u,@bytes)",c,tx);cmd.Parameters.AddWithValue("id",q.Id);cmd.Parameters.AddWithValue("task",task);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("bytes",bytes);await cmd.ExecuteNonQueryAsync(ct);await DatabaseSession.Audit(c,tx,a,"expense.created",task,ct);}return new{id=q.Id};},ct);
    }
    public async Task<object> Expenses(Actor a,Guid task,CancellationToken ct)
    {
        await Scope(a,task,ct);return await db.Run<object>(a,async(c,tx)=>{await Channel(c,tx,task,"FINANCE",false,ct);await using var cmd=new NpgsqlCommand("SELECT id,sealed_details,state,revision,submitted_by FROM core.expense WHERE task_id=@task ORDER BY created_at,id LIMIT 100",c,tx);cmd.Parameters.AddWithValue("task",task);await using var rd=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await rd.ReadAsync(ct))items.Add(new{id=rd.GetGuid(0),encryptedDetails=Convert.ToBase64String(rd.GetFieldValue<byte[]>(1)),state=rd.GetString(2),revision=rd.GetInt64(3),submittedBy=rd.GetGuid(4)});return new{items};},ct);
    }
    public async Task ExpenseState(Actor a,Guid task,Guid id,ExpenseStateRequest q,CancellationToken ct)
    {
        await Scope(a,task,ct);var reason=q.EncryptedReason is null?null:TaskRules.Decode(q.EncryptedReason);
        await db.Run(a,async(c,tx)=>{await Channel(c,tx,task,"FINANCE",true,ct);await using var get=new NpgsqlCommand("SELECT state,submitted_by,revision FROM core.expense WHERE id=@id AND task_id=@task FOR UPDATE",c,tx);get.Parameters.AddWithValue("id",id);get.Parameters.AddWithValue("task",task);await using var rd=await get.ExecuteReaderAsync(ct);if(!await rd.ReadAsync(ct))throw new ApiFailure(404,"expense_not_found");var from=rd.GetString(0);var submitter=rd.GetGuid(1);var rev=rd.GetInt64(2);await rd.DisposeAsync();
            await using var permission=new NpgsqlCommand("SELECT EXISTS(SELECT 1 FROM core.task t WHERE t.id=@task AND t.owner_id=@u) OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=@task AND m.person_id=@u AND m.money_access='approve' AND m.removed_at IS NULL)",c,tx);permission.Parameters.AddWithValue("task",task);permission.Parameters.AddWithValue("u",a.UserId);var mayApprove=a.Manager&&await permission.ExecuteScalarAsync(ct) is true;
            var allowed=(from,q.State) switch{("draft","submitted")=>submitter==a.UserId,("submitted","approved" or "rejected")=>mayApprove&&submitter!=a.UserId,("approved","paid")=>mayApprove&&submitter!=a.UserId,("draft","cancelled")=>submitter==a.UserId,("approved" or "paid","cancelled")=>mayApprove&&submitter!=a.UserId&&reason is not null,_=>false};
            if(!allowed)throw new ApiFailure(403,"expense_transition_forbidden");if(rev!=q.ExpectedRevision)throw new ApiFailure(409,"expense_revision_conflict");if(q.State is "rejected" or "cancelled" &&reason is null)throw new ApiFailure(400,"reason_required");
            await using var cmd=new NpgsqlCommand("UPDATE core.expense SET state=@state,revision=revision+1,approved_by=CASE WHEN @state='approved' THEN @u ELSE approved_by END WHERE id=@id; INSERT INTO core.expense_event(id,expense_id,actor_id,from_state,to_state,sealed_reason,revision) VALUES(@event,@id,@u,@from,@state,@reason,@rev)",c,tx);cmd.Parameters.AddWithValue("state",q.State);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("event",Guid.CreateVersion7());cmd.Parameters.AddWithValue("from",from);cmd.Parameters.AddWithValue("reason",NpgsqlDbType.Bytea,reason??(object)DBNull.Value);cmd.Parameters.AddWithValue("rev",rev+1);await cmd.ExecuteNonQueryAsync(ct);await DatabaseSession.Audit(c,tx,a,"expense."+q.State,task,ct);return true;},ct);
    }
    public Task<object> Notifications(Actor a,long after,CancellationToken ct)
    {
        if(after<0)throw new ApiFailure(400,"invalid_cursor");return db.Run<object>(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("SELECT id,task_id,created_at FROM jobs.outbox WHERE id>@after ORDER BY id LIMIT 100",c,tx);cmd.Parameters.AddWithValue("after",after);await using var rd=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await rd.ReadAsync(ct))items.Add(new{id=rd.GetInt64(0),taskId=rd.IsDBNull(1)?(Guid?)null:rd.GetGuid(1),createdAt=rd.GetDateTime(2),message="لديك تحديث جديد"});return new{items};},ct);
    }
}
