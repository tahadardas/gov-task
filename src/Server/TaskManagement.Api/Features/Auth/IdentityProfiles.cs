using Npgsql;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Auth;
public sealed record UserProfileRequest(string DisplayName,long ExpectedRevision,string? UserName = null,string? Role = null);
public sealed partial class IdentityService
{
    public async Task UpdateProfile(Actor a,Guid user,UserProfileRequest q,CancellationToken ct)
    {
        if(!a.Manager)throw new ApiFailure(403,"manager_required");var display=q.DisplayName.Trim();if(display.Length is <1 or >150)throw new ApiFailure(400,"invalid_display_name");
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);await Bind(c,tx,a,ct);
        await using var get=new NpgsqlCommand("SELECT user_name,role,revision FROM auth.app_user WHERE id=@u FOR UPDATE",c,tx);get.Parameters.AddWithValue("u",user);await using var r=await get.ExecuteReaderAsync(ct);if(!await r.ReadAsync(ct))throw new ApiFailure(404,"user_not_found");var name=r.GetString(0);var role=r.GetString(1);var revision=r.GetInt64(2);await r.DisposeAsync();
        if(role is "principal" or "manager"&&a.Role!="principal")throw new ApiFailure(403,"principal_required");
        if(q.UserName is not null&&q.UserName!=name)throw new ApiFailure(409,"credential_alias_immutable");
        if(q.Role is not null&&q.Role!=role)throw new ApiFailure(409,"role_change_requires_secure_reenrollment");
        if(revision!=q.ExpectedRevision)throw new ApiFailure(409,"user_revision_conflict");
        await using var save=new NpgsqlCommand("UPDATE auth.app_user SET display_name=@display,revision=revision+1 WHERE id=@u",c,tx);save.Parameters.AddWithValue("display",display);save.Parameters.AddWithValue("u",user);await save.ExecuteNonQueryAsync(ct);await tx.CommitAsync(ct);
    }
}
