using Microsoft.AspNetCore.Authorization;
using Npgsql;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Auth;
public sealed record PermissionsRequest(string[] Permissions);
public sealed record PermissionRequirement(string Code) : IAuthorizationRequirement;
public sealed class PermissionHandler(PermissionService permissions) : AuthorizationHandler<PermissionRequirement>
{
    protected override async Task HandleRequirementAsync(AuthorizationHandlerContext context,PermissionRequirement requirement)
    {
        if(context.User.Identity?.IsAuthenticated!=true)return;
        var a=Actor.From(context.User);
        if(a.Role=="principal"||(a.Role=="manager"||a.Role=="technical"&&requirement.Code=="audit.read")&&await permissions.Has(a,requirement.Code,CancellationToken.None))context.Succeed(requirement);
    }
}
public sealed class PermissionService(IConfiguration config) : IDisposable
{
    public static readonly string[] Codes=["users.manage","devices.manage","reports.read","reports.export","audit.read","task.create","task.edit","task.assign","task.transition","finance.manage","crypto.manage"];
    private readonly NpgsqlDataSource source=NpgsqlDataSource.Create(config.GetConnectionString("IdentityDb")!);
    public async Task<string[]> List(Actor a,CancellationToken ct)
    {
        if(a.Role=="principal")return Codes;
        await using var cmd=source.CreateCommand("SELECT code FROM auth.user_permission WHERE user_id=@u ORDER BY code");cmd.Parameters.AddWithValue("u",a.UserId);await using var r=await cmd.ExecuteReaderAsync(ct);var codes=new List<string>();while(await r.ReadAsync(ct))codes.Add(r.GetString(0));return codes.ToArray();
    }
    /// <summary>Internal staff directory for name resolution: ids and display names of enabled users only; roles only for managers.</summary>
    public async Task<object> Directory(Actor a,CancellationToken ct)
    {
        await using var cmd=source.CreateCommand("SELECT id,display_name,role FROM auth.app_user WHERE enabled ORDER BY display_name,id LIMIT 500");await using var r=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();
        while(await r.ReadAsync(ct))items.Add(a.Manager?new{id=r.GetGuid(0),displayName=r.GetString(1),role=r.GetString(2)}:new{id=r.GetGuid(0),displayName=r.GetString(1),role=(string?)null});return new{items};
    }
    public async Task<string> DisplayName(Actor a,CancellationToken ct)
    {
        await using var cmd=source.CreateCommand("SELECT display_name FROM auth.app_user WHERE id=@u AND enabled");cmd.Parameters.AddWithValue("u",a.UserId);return await cmd.ExecuteScalarAsync(ct) as string??"";
    }
    public async Task<string[]> ListFor(Actor a,Guid user,CancellationToken ct)
    {
        if(a.Role!="principal")throw new ApiFailure(403,"principal_required");
        await using var cmd=source.CreateCommand("SELECT code FROM auth.user_permission WHERE user_id=@u ORDER BY code");cmd.Parameters.AddWithValue("u",user);await using var r=await cmd.ExecuteReaderAsync(ct);var codes=new List<string>();while(await r.ReadAsync(ct))codes.Add(r.GetString(0));return codes.ToArray();
    }
    public async Task<bool> Has(Actor a,string code,CancellationToken ct)=>Array.IndexOf(await List(a,ct),code)>=0;
    public async Task Grant(Actor a,Guid id,PermissionsRequest q,CancellationToken ct)
    {
        if(a.Role!="principal")throw new ApiFailure(403,"principal_required");
        if(q.Permissions.Length>Codes.Length||q.Permissions.Distinct().Count()!=q.Permissions.Length||q.Permissions.Except(Codes).Any())throw new ApiFailure(400,"invalid_permissions");
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);
        await using var bind=new NpgsqlCommand("SELECT auth.bind_session(@u,@d,@s)",c,tx);bind.Parameters.AddWithValue("u",a.UserId);bind.Parameters.AddWithValue("d",a.DeviceId);bind.Parameters.AddWithValue("s",a.SessionId);await bind.ExecuteScalarAsync(ct);
        await using var get=new NpgsqlCommand("SELECT role FROM auth.app_user WHERE id=@id AND enabled FOR UPDATE",c,tx);get.Parameters.AddWithValue("id",id);var role=await get.ExecuteScalarAsync(ct) as string??throw new ApiFailure(404,"user_not_found");
        if(role=="technical"&&q.Permissions.Any(x=>x!="audit.read")||role=="employee"&&q.Permissions.Length!=0)throw new ApiFailure(403,"role_permission_mismatch");
        await using var save=new NpgsqlCommand("DELETE FROM auth.user_permission WHERE user_id=@id; INSERT INTO auth.user_permission(code,user_id,granted_by) SELECT unnest(@codes),@id,@u",c,tx);save.Parameters.AddWithValue("id",id);save.Parameters.AddWithValue("u",a.UserId);save.Parameters.AddWithValue("codes",q.Permissions);await save.ExecuteNonQueryAsync(ct);
        // Metadata only, never credential or requested permission payload.
        await using var audit=new NpgsqlCommand("SELECT auth.audit_permission_change(@id)",c,tx);audit.Parameters.AddWithValue("id",id);await audit.ExecuteScalarAsync(ct);await tx.CommitAsync(ct);
    }
    public void Dispose()=>source.Dispose();
}
