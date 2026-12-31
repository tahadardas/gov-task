using System.Buffers.Binary;
using System.Security.Cryptography;
using Npgsql;
using TaskManagement.Api.Database;
namespace TaskManagement.Api.Features.Tasks;
public static class AttachmentEndpoints
{
    public static void ValidateEnvelope(byte[] bytes)
    {
        if(bytes.Length>TaskRules.MaxAttachmentBytes)throw new ApiFailure(413,"attachment_too_large");
        if(bytes.Length<35||!bytes.AsSpan(0,4).SequenceEqual("TMA2"u8))throw new ApiFailure(400,"tma2_envelope_required");
        var length=BinaryPrimitives.ReadUInt64BigEndian(bytes.AsSpan(11,8));
        if(length>26207981UL||19UL+length+Math.Max(1UL,(length+65535UL)/65536UL)*16UL!=(ulong)bytes.Length)throw new ApiFailure(400,"invalid_attachment_envelope");
    }
    public static IEndpointRouteBuilder MapAttachmentEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapPost("/api/v1/tasks/{taskId:guid}/channels/{channel}/attachments/{id:guid}",async(Guid taskId,string channel,Guid id,long epoch,Guid? expenseId,HttpContext h,DatabaseSession db,TaskRepository tasks,CancellationToken ct)=>
        {
            if(id==Guid.Empty||channel is not("WORK" or "CHAT" or "FINANCE" or "RESTRICTED")||epoch<0||h.Request.ContentType!="application/octet-stream")throw new ApiFailure(400,"invalid_attachment_request");
            if(h.Request.ContentLength>TaskRules.MaxAttachmentBytes)throw new ApiFailure(413,"attachment_too_large");
            var actor=Actor.From(h.User);await tasks.GetAsync(actor,taskId,ct);
            await using var buffer=new MemoryStream();var chunk=new byte[65536];int n;
            while((n=await h.Request.Body.ReadAsync(chunk,ct))>0){if(buffer.Length+n>TaskRules.MaxAttachmentBytes)throw new ApiFailure(413,"attachment_too_large");await buffer.WriteAsync(chunk.AsMemory(0,n),ct);}
            var bytes=buffer.ToArray();ValidateEnvelope(bytes);var hash=SHA256.HashData(bytes);
            return Results.Ok(await db.Run<object>(actor,async(c,tx)=>
            {
                if(expenseId.HasValue){if(channel!="FINANCE")throw new ApiFailure(400,"expense_attachment_requires_finance");await using var expense=new NpgsqlCommand("SELECT 1 FROM core.expense WHERE id=@expense AND task_id=@task",c,tx);expense.Parameters.AddWithValue("expense",expenseId.Value);expense.Parameters.AddWithValue("task",taskId);if(await expense.ExecuteScalarAsync(ct) is null)throw new ApiFailure(400,"expense_task_mismatch");}
                await using var scope=new NpgsqlCommand("SELECT ch.epoch,ch.frozen,cd.can_write FROM core.channel ch JOIN core.channel_device cd ON cd.task_id=ch.task_id AND cd.channel=ch.kind WHERE ch.task_id=@task AND ch.kind=@channel AND cd.device_id=auth.device_id() AND cd.removed_at IS NULL FOR UPDATE OF ch",c,tx);scope.Parameters.AddWithValue("task",taskId);scope.Parameters.AddWithValue("channel",channel);await using var rd=await scope.ExecuteReaderAsync(ct);if(!await rd.ReadAsync(ct))throw new ApiFailure(404,"channel_not_found");if(rd.GetInt64(0)!=epoch||rd.GetBoolean(1)||!rd.GetBoolean(2))throw new ApiFailure(409,"channel_frozen_or_stale_epoch");await rd.DisposeAsync();
                await using(var old=new NpgsqlCommand("SELECT sha256,created_by,expense_id FROM core.attachment WHERE id=@id AND task_id=@task AND channel=@ch",c,tx)){old.Parameters.AddWithValue("id",id);old.Parameters.AddWithValue("task",taskId);old.Parameters.AddWithValue("ch",channel);await using var prior=await old.ExecuteReaderAsync(ct);if(await prior.ReadAsync(ct)){if(prior.GetGuid(1)!=actor.UserId||(prior.IsDBNull(2)?(Guid?)null:prior.GetGuid(2))!=expenseId||!CryptographicOperations.FixedTimeEquals(prior.GetFieldValue<byte[]>(0),hash))throw new ApiFailure(409,"idempotency_conflict");return new{id,sha256=Convert.ToHexString(hash)};}}
                await using var cmd=new NpgsqlCommand("INSERT INTO core.attachment(id,task_id,channel,envelope_version,sealed_payload,sha256,created_by,expense_id) VALUES(@id,@task,@ch,2,@bytes,@hash,@u,@expense)",c,tx);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("task",taskId);cmd.Parameters.AddWithValue("ch",channel);cmd.Parameters.AddWithValue("bytes",bytes);cmd.Parameters.AddWithValue("hash",hash);cmd.Parameters.AddWithValue("u",actor.UserId);cmd.Parameters.AddWithValue("expense",NpgsqlTypes.NpgsqlDbType.Uuid,expenseId??(object)DBNull.Value);await cmd.ExecuteNonQueryAsync(ct);await DatabaseSession.Audit(c,tx,actor,"attachment.stored",taskId,ct);return new{id,sha256=Convert.ToHexString(hash)};
            },ct));
        }).RequireAuthorization();
        routes.MapGet("/api/v1/tasks/{taskId:guid}/channels/{channel}/attachments",async(Guid taskId,string channel,Guid? expenseId,HttpContext h,DatabaseSession db,CancellationToken ct)=>Results.Ok(await db.Run<object>(Actor.From(h.User),async(c,tx)=>{
            if(channel is not("WORK" or "CHAT" or "FINANCE" or "RESTRICTED"))throw new ApiFailure(400,"invalid_channel");await using var cmd=new NpgsqlCommand("SELECT id,sha256,expense_id,created_at,octet_length(sealed_payload) FROM core.attachment WHERE task_id=@task AND channel=@ch AND (@expense IS NULL OR expense_id=@expense) ORDER BY created_at,id LIMIT 100",c,tx);cmd.Parameters.AddWithValue("task",taskId);cmd.Parameters.AddWithValue("ch",channel);cmd.Parameters.AddWithValue("expense",NpgsqlTypes.NpgsqlDbType.Uuid,expenseId??(object)DBNull.Value);await using var r=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await r.ReadAsync(ct))items.Add(new{id=r.GetGuid(0),sha256=Convert.ToHexString(r.GetFieldValue<byte[]>(1)),expenseId=r.IsDBNull(2)?(Guid?)null:r.GetGuid(2),createdAt=r.GetDateTime(3),size=r.GetInt32(4)});return new{items};
        },ct))).RequireAuthorization();
        routes.MapGet("/api/v1/tasks/{taskId:guid}/channels/{channel}/attachments/{id:guid}",async(Guid taskId,string channel,Guid id,HttpContext h,DatabaseSession db,TaskRepository tasks,CancellationToken ct)=>
        {
            var actor=Actor.From(h.User);await tasks.GetAsync(actor,taskId,ct);
            await db.Run(actor,async(c,tx)=>{await DatabaseSession.Audit(c,tx,actor,"attachment.download_requested",taskId,ct);await using var cmd=new NpgsqlCommand("SELECT sealed_payload FROM core.attachment WHERE id=@id AND task_id=@task AND channel=@ch",c,tx);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("task",taskId);cmd.Parameters.AddWithValue("ch",channel);await using var rd=await cmd.ExecuteReaderAsync(System.Data.CommandBehavior.SequentialAccess,ct);if(!await rd.ReadAsync(ct))throw new ApiFailure(404,"attachment_not_found");h.Response.ContentType="application/octet-stream";h.Response.Headers.ContentDisposition="attachment";await using var stream=rd.GetStream(0);await stream.CopyToAsync(h.Response.Body,65536,ct);return true;},ct);
            return Results.Empty;
        }).RequireAuthorization();
        return routes;
    }
}
