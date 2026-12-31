using Npgsql;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Auth;
public sealed record UserRoleRequest(string Role,long ExpectedRevision,string Totp,Guid ChallengeId,string DeviceSignature,string? SignedRevocations = null);
public sealed record UserRoleResult(Guid UserId,string Role,long Revision,bool RequiresAdminCertificate,bool RequiresNewDevice);
public sealed partial class IdentityService
{
    public async Task<UserRoleResult> ChangeRole(Actor a,Guid user,UserRoleRequest q,CancellationToken ct)
    {
        if(a.Role!="principal")throw new ApiFailure(403,"principal_required");
        if(q.Role=="principal")throw new ApiFailure(409,"principal_governance_required");
        if(q.Role is not("employee" or "technical" or "manager"))throw new ApiFailure(400,"invalid_role");
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);await StepUp(c,tx,a,null,q.Totp,q.ChallengeId,q.DeviceSignature,ct);
        await using var get=new NpgsqlCommand("SELECT role,revision FROM auth.app_user WHERE id=@u AND enabled FOR UPDATE",c,tx);get.Parameters.AddWithValue("u",user);await using var r=await get.ExecuteReaderAsync(ct);if(!await r.ReadAsync(ct))throw new ApiFailure(404,"user_not_found");var oldRole=r.GetString(0);var revision=r.GetInt64(1);await r.DisposeAsync();
        if(oldRole=="principal") {await using var count=new NpgsqlCommand("SELECT count(*) FROM auth.app_user WHERE role='principal' AND enabled",c,tx);throw new ApiFailure(409,(long)(await count.ExecuteScalarAsync(ct))!<=1?"last_principal_governance_required":"principal_governance_required");}
        if(user==a.UserId)throw new ApiFailure(403,"cannot_change_own_role");
        if(revision!=q.ExpectedRevision)throw new ApiFailure(409,"user_revision_conflict");if(oldRole==q.Role)throw new ApiFailure(400,"role_unchanged");
        if(q.Role!="manager")
        {
            await using var owned=new NpgsqlCommand("SELECT auth.has_owned_tasks(@u)",c,tx);owned.Parameters.AddWithValue("u",user);if(await owned.ExecuteScalarAsync(ct) is true)throw new ApiFailure(409,"owned_tasks_require_transfer");
            await using var devices=new NpgsqlCommand("SELECT id FROM auth.device WHERE user_id=@u AND mls_credential IS NOT NULL ORDER BY id",c,tx);devices.Parameters.AddWithValue("u",user);await using var d=await devices.ExecuteReaderAsync(ct);var certified=new List<Guid>();while(await d.ReadAsync(ct))certified.Add(d.GetGuid(0));await d.DisposeAsync();
            if(certified.Count>0&&q.SignedRevocations is null)throw new ApiFailure(403,"signed_revocations_required");
            if(q.SignedRevocations is not null)await CryptoEnrollmentService.ApplyRevocations(c,tx,TaskRules.Decode(q.SignedRevocations,131072),certified.ToArray(),ct);
        }
        else if(q.SignedRevocations is not null)throw new ApiFailure(400,"unexpected_promotion_revocations");
        await using var apply=new NpgsqlCommand("SELECT auth.apply_common_role_change(@u,@role,@revision)",c,tx);apply.Parameters.AddWithValue("u",user);apply.Parameters.AddWithValue("role",q.Role);apply.Parameters.AddWithValue("revision",q.ExpectedRevision);var next=(long)(await apply.ExecuteScalarAsync(ct))!;await tx.CommitAsync(ct);return new(user,q.Role,next,q.Role=="manager",q.Role!="manager");
    }
}
