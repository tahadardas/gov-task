using Npgsql;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Reports;
public sealed class AuditReader(IConfiguration config) : IDisposable
{
    private readonly NpgsqlDataSource? source=string.IsNullOrWhiteSpace(config.GetConnectionString("AuditDb"))?null:NpgsqlDataSource.Create(config.GetConnectionString("AuditDb")!);
    public async Task<object> Read(long after,int limit,CancellationToken ct)
    {
        if(after<0||limit is <1 or >100)throw new ApiFailure(400,"invalid_cursor");if(source is null)throw new ApiFailure(503,"audit_unconfigured");
        await using var cmd=source.CreateCommand("SELECT id,actor_device,action,entity_type,entity_id,created_at,previous_hash,event_hash,jsonb_build_object('id',id,'device',actor_device,'action',action,'type',entity_type,'entity',entity_id,'context',context,'created',created_at AT TIME ZONE 'UTC')::text FROM core.audit_event WHERE id>@after ORDER BY id LIMIT @limit");cmd.Parameters.AddWithValue("after",after);cmd.Parameters.AddWithValue("limit",limit);await using var r=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await r.ReadAsync(ct))items.Add(new{id=r.GetInt64(0),deviceId=r.IsDBNull(1)?(Guid?)null:r.GetGuid(1),action=r.GetString(2),entityType=r.GetString(3),entityId=r.IsDBNull(4)?(Guid?)null:r.GetGuid(4),createdAt=r.GetDateTime(5),previousHash=r.IsDBNull(6)?null:Convert.ToBase64String(r.GetFieldValue<byte[]>(6)),eventHash=r.IsDBNull(7)?null:Convert.ToBase64String(r.GetFieldValue<byte[]>(7)),canonicalPayload=r.GetString(8)});
        return new{items,trustedExternalAnchor=(object?)null,verificationLimits="Hashes verify continuity within returned records only. Independently obtain and trust an external anchor to detect a rewritten or truncated chain. Legacy records have null hashes."};
    }
    public static async Task Guard(string connection,CancellationToken ct)
    {
        await using var ds=NpgsqlDataSource.Create(connection);await using var cmd=ds.CreateCommand("SELECT pg_has_role(current_user,'rt_audit','USAGE') AND NOT pg_has_role(current_user,'rt_api','USAGE') AND NOT pg_has_role(current_user,'rt_identity','USAGE') AND NOT pg_has_role(current_user,'rt_scheduler','USAGE') AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('core','auth','jobs') AND c.relkind='r' AND has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE'))");if(await cmd.ExecuteScalarAsync(ct) is not true)throw new InvalidOperationException("AuditDb must be a read-only rt_audit account, without runtime/identity/scheduler privileges.");
    }
    public void Dispose()=>source?.Dispose();
}
public static class AuditEndpoints
{
    public static IEndpointRouteBuilder MapAuditEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapGet("/api/v1/audit",async(long? after,int? limit,AuditReader reader,CancellationToken ct)=>Results.Ok(await reader.Read(after??0,limit??100,ct))).RequireAuthorization("audit.read");return routes;
    }
}
