using System.Security.Cryptography;
using Npgsql;
using NpgsqlTypes;
using TaskManagement.Api.Database;
namespace TaskManagement.Api.Features.Tasks;
public sealed record MembershipRequest(Guid Id,long BaseEpoch,Guid[] Devices,Guid[] Writers,string Commit,string? Welcome = null);
public sealed record KeyPackageRequest(Guid Id,string Package,DateTimeOffset ExpiresAt);
public sealed record FinanceAccessRequest(string Access);
public sealed record KeyPackageClaimRequest(Guid? IdempotencyKey = null);
public static class MembershipEndpoints
{
    public static IEndpointRouteBuilder MapMembershipEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapPut("/api/v1/tasks/{id:guid}/members/{personId:guid}/finance",async(Guid id,Guid personId,FinanceAccessRequest q,HttpContext h,DatabaseSession db,CancellationToken ct)=>
        {var a=Actor.From(h.User);await db.Run(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("SELECT core.set_finance_access(@task,@person,@access)",c,tx);cmd.Parameters.AddWithValue("task",id);cmd.Parameters.AddWithValue("person",personId);cmd.Parameters.AddWithValue("access",q.Access);await cmd.ExecuteScalarAsync(ct);await DatabaseSession.Audit(c,tx,a,"finance.access_changed",id,ct);return true;},ct);return Results.NoContent();}).RequireAuthorization("finance.manage");
        routes.MapGet("/api/v1/crypto/key-packages/available",async(HttpContext h,DatabaseSession db,CancellationToken ct)=>{var a=Actor.From(h.User);return Results.Ok(await db.Run<object>(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("SELECT count(*) FROM core.key_package WHERE device_id=auth.device_id() AND consumed_at IS NULL AND expires_at>now()",c,tx);var n=(long)(await cmd.ExecuteScalarAsync(ct))!;return new{available=n};},ct));}).RequireAuthorization();
        routes.MapPost("/api/v1/tasks/{id:guid}/channels/{channel}/key-packages/{deviceId:guid}/claim",async(Guid id,string channel,Guid deviceId,HttpContext h,DatabaseSession db,CancellationToken ct)=>
        {if(channel is not("WORK" or "CHAT" or "FINANCE" or "RESTRICTED"))throw new ApiFailure(400,"invalid_channel");var q=h.Request.ContentLength is >0||h.Request.Headers.ContainsKey("Transfer-Encoding")?await h.Request.ReadFromJsonAsync<KeyPackageClaimRequest>(ct):null;var a=Actor.From(h.User);return Results.Ok(await db.Run<object>(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("SELECT core.claim_key_package(@task,@ch,@d,@ticket)",c,tx);cmd.Parameters.AddWithValue("task",id);cmd.Parameters.AddWithValue("ch",channel);cmd.Parameters.AddWithValue("d",deviceId);cmd.Parameters.AddWithValue("ticket",NpgsqlDbType.Uuid,q?.IdempotencyKey??(object)DBNull.Value);var bytes=await cmd.ExecuteScalarAsync(ct) as byte[];if(bytes is null)throw new ApiFailure(404,"key_package_not_found");return new{package=Convert.ToBase64String(bytes)};},ct));}).RequireAuthorization("crypto.manage");
        routes.MapPost("/api/v1/tasks/{id:guid}/channels/{channel}/membership",async(Guid id,string channel,MembershipRequest q,HttpContext h,DatabaseSession db,TaskRepository tasks,CancellationToken ct)=>
        {
            if(channel is not("WORK" or "CHAT" or "FINANCE" or "RESTRICTED")||q.Id==Guid.Empty||q.BaseEpoch<0||q.Devices.Length is <1 or >50||q.Writers.Length>50)throw new ApiFailure(400,"invalid_membership");
            var a=Actor.From(h.User);await tasks.GetAsync(a,id,ct);var commit=TaskRules.Decode(q.Commit);var welcome=q.Welcome is null?null:TaskRules.Decode(q.Welcome);
            return Results.Ok(await db.Run<object>(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("SELECT core.apply_membership(@task,@ch,@base,@id,@devices,@writes,@commit,@welcome)",c,tx);cmd.Parameters.AddWithValue("task",id);cmd.Parameters.AddWithValue("ch",channel);cmd.Parameters.AddWithValue("base",q.BaseEpoch);cmd.Parameters.AddWithValue("id",q.Id);cmd.Parameters.AddWithValue("devices",q.Devices);cmd.Parameters.AddWithValue("writes",q.Writers);cmd.Parameters.AddWithValue("commit",commit);cmd.Parameters.AddWithValue("welcome",NpgsqlDbType.Bytea,welcome??(object)DBNull.Value);var epoch=await cmd.ExecuteScalarAsync(ct);await DatabaseSession.Audit(c,tx,a,"channel.membership_changed",id,ct);return new{epoch};},ct));
        }).RequireAuthorization("crypto.manage");
        routes.MapPost("/api/v1/crypto/key-packages",async(KeyPackageRequest q,HttpContext h,DatabaseSession db,CancellationToken ct)=>
        {
            if(q.Id==Guid.Empty||q.ExpiresAt<=DateTimeOffset.UtcNow||q.ExpiresAt>DateTimeOffset.UtcNow.AddDays(7))throw new ApiFailure(400,"invalid_key_package");var bytes=TaskRules.Decode(q.Package,16384);var a=Actor.From(h.User);
            await db.Run(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("INSERT INTO core.key_package(id,device_id,package,fingerprint,expires_at) VALUES(@id,@d,@bytes,@hash,@expires)",c,tx);cmd.Parameters.AddWithValue("id",q.Id);cmd.Parameters.AddWithValue("d",a.DeviceId);cmd.Parameters.AddWithValue("bytes",bytes);cmd.Parameters.AddWithValue("hash",SHA256.HashData(bytes));cmd.Parameters.AddWithValue("expires",q.ExpiresAt.UtcDateTime);await cmd.ExecuteNonQueryAsync(ct);return true;},ct);return Results.Created("/api/v1/crypto/key-packages",new{id=q.Id});
        }).RequireAuthorization();
        routes.MapGet("/api/v1/tasks/{id:guid}/channels/{channel}/welcome",async(Guid id,string channel,HttpContext h,DatabaseSession db,TaskRepository tasks,CancellationToken ct)=>
        {
            var a=Actor.From(h.User);await tasks.GetAsync(a,id,ct);return Results.Ok(await db.Run<object>(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("SELECT w.update_id,w.sealed_welcome,m.base_epoch FROM core.welcome w JOIN core.membership_update m ON m.id=w.update_id WHERE m.task_id=@task AND m.channel=@ch ORDER BY m.base_epoch DESC LIMIT 1",c,tx);cmd.Parameters.AddWithValue("task",id);cmd.Parameters.AddWithValue("ch",channel);await using var rd=await cmd.ExecuteReaderAsync(ct);if(!await rd.ReadAsync(ct))throw new ApiFailure(404,"welcome_not_found");return new{id=rd.GetGuid(0),welcome=Convert.ToBase64String(rd.GetFieldValue<byte[]>(1)),epoch=rd.GetInt64(2)+1};},ct));
        }).RequireAuthorization();
        return routes;
    }
}
