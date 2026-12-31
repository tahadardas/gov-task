using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Auth;
public sealed record IdentityStepUpRequest(string CurrentPassword,string Totp,Guid ChallengeId,string DeviceSignature);
public sealed record MfaConfirmRequest(Guid Id,string Totp);
public sealed record RecoveryIssueRequest(Guid UserId,Guid DeviceId,string DevicePublicKey,string ConfirmedFingerprint,string Totp,Guid ChallengeId,string DeviceSignature,string? SignedRevocations = null);
public sealed record RecoveryClaimRequest(string RecoveryToken,Guid DeviceId,Guid ChallengeId,string DeviceSignature,string NewPassword,string NewTotpSecret,string NewTotp,string Client);

public static class IdentityRecoveryEndpoints
{
    public static IEndpointRouteBuilder MapIdentityRecoveryEndpoints(this IEndpointRouteBuilder routes)
    {
        var g=routes.MapGroup("/api/v1/auth").RequireAuthorization();
        g.MapPost("/mfa/begin",async(IdentityStepUpRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>Results.Ok(await s.BeginMfa(Actor.From(h.User),q,ct))).RequireRateLimiting("identity-step-up");
        g.MapPost("/mfa/confirm",async(MfaConfirmRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>{await s.ConfirmMfa(Actor.From(h.User),q,ct);return Results.NoContent();}).RequireRateLimiting("identity-step-up");
        g.MapPost("/mfa/backup-codes",async(IdentityStepUpRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>Results.Ok(await s.BackupCodes(Actor.From(h.User),q,ct))).RequireRateLimiting("identity-step-up");
        g.MapPost("/recovery/tickets",async(RecoveryIssueRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>Results.Ok(await s.IssueRecovery(Actor.From(h.User),q,ct))).RequireRateLimiting("identity-step-up");
        g.MapPost("/recovery/claim",async(RecoveryClaimRequest q,HttpContext h,IdentityService s,IAntiforgery af,CancellationToken ct)=>{
            if(q.Client is not("web" or "android"))throw new ApiFailure(400,"invalid_client");
            if(q.Client=="web")await af.ValidateRequestAsync(h);else if(h.Request.Headers.ContainsKey("Origin"))throw new ApiFailure(400,"invalid_client");
            await s.ClaimRecovery(q,ct);return Results.NoContent();
        }).AllowAnonymous().RequireRateLimiting("login");
        return routes;
    }
}

public sealed partial class IdentityService
{
    private static byte[]? TokenBytes(string token,int length)
    {
        if(token.Length!=(length*8+5)/6||token.Any(x=>!char.IsAsciiLetterOrDigit(x)&&x is not('_' or '-')))return null;
        try{var b=Base64UrlEncoder.DecodeBytes(token);return b.Length==length&&Base64UrlEncoder.Encode(b)==token?b:null;}catch(Exception e)when(e is FormatException or ArgumentException){return null;}
    }
    private static async Task<bool> ConsumeBackupCode(NpgsqlConnection c,NpgsqlTransaction tx,Guid user,string token,CancellationToken ct)
    {
        var bytes=TokenBytes(token,20);if(bytes is null)return false;await using var cmd=new NpgsqlCommand("UPDATE auth.mfa_backup_code SET consumed_at=now() WHERE user_id=@u AND hash=@hash AND consumed_at IS NULL AND revoked_at IS NULL RETURNING id",c,tx);cmd.Parameters.AddWithValue("u",user);cmd.Parameters.AddWithValue("hash",SHA256.HashData(bytes));return await cmd.ExecuteScalarAsync(ct) is Guid;
    }
    private async Task StepUp(NpgsqlConnection c,NpgsqlTransaction tx,Actor a,string? password,string code,Guid challengeId,string signature,CancellationToken ct)
    {
        await Bind(c,tx,a,ct);if(code.Length!=6||signature.Length>256||password?.Length>256)throw new ApiFailure(401,"invalid_step_up");
        await using var get=new NpgsqlCommand("SELECT password_hash,totp_protected,last_totp_step FROM auth.app_user WHERE id=@u AND enabled FOR UPDATE",c,tx);get.Parameters.AddWithValue("u",a.UserId);await using var r=await get.ExecuteReaderAsync(ct);if(!await r.ReadAsync(ct))throw new ApiFailure(401,"invalid_step_up");var hash=r.GetString(0);var seed=r.GetString(1);var last=r.GetInt64(2);await r.DisposeAsync();var step=Totp.Match(protector.Unprotect(seed),code,DateTimeOffset.UtcNow);
        await using var keyCmd=new NpgsqlCommand("SELECT credential FROM auth.device WHERE id=@d AND user_id=@u AND approved_at IS NOT NULL AND revoked_at IS NULL FOR UPDATE",c,tx);keyCmd.Parameters.AddWithValue("d",a.DeviceId);keyCmd.Parameters.AddWithValue("u",a.UserId);var key=await keyCmd.ExecuteScalarAsync(ct) as byte[];
        await using var challenge=new NpgsqlCommand("UPDATE auth.device_challenge SET consumed_at=now() WHERE id=@id AND device_id=@d AND consumed_at IS NULL AND expires_at>now() RETURNING challenge",c,tx);challenge.Parameters.AddWithValue("id",challengeId);challenge.Parameters.AddWithValue("d",a.DeviceId);var nonce=await challenge.ExecuteScalarAsync(ct) as byte[];
        if(step<=last||password is not null&&hasher.VerifyHashedPassword("",hash,password)==PasswordVerificationResult.Failed||key is null||nonce is null||!VerifyDevice(key,nonce,signature))throw new ApiFailure(401,"invalid_step_up");
        await using var save=new NpgsqlCommand("UPDATE auth.app_user SET last_totp_step=@step WHERE id=@u",c,tx);save.Parameters.AddWithValue("step",step);save.Parameters.AddWithValue("u",a.UserId);await save.ExecuteNonQueryAsync(ct);
    }
    private static string NewSeed()
    {
        var bytes=RandomNumberGenerator.GetBytes(20);const string alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";var output=new StringBuilder(32);var bits=0;var value=0;
        foreach(var b in bytes){value=(value<<8)|b;bits+=8;while(bits>=5){bits-=5;output.Append(alphabet[(value>>bits)&31]);value&=(1<<bits)-1;}}return output.ToString();
    }
    public async Task<object> BeginMfa(Actor a,IdentityStepUpRequest q,CancellationToken ct)
    {
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);await StepUp(c,tx,a,q.CurrentPassword,q.Totp,q.ChallengeId,q.DeviceSignature,ct);
        var id=Guid.CreateVersion7();var seed=NewSeed();var expires=DateTimeOffset.UtcNow.AddMinutes(10);
        await using var cmd=new NpgsqlCommand("UPDATE auth.mfa_pending SET revoked_at=now(),protected_seed=NULL WHERE user_id=@u AND consumed_at IS NULL AND revoked_at IS NULL; INSERT INTO auth.mfa_pending(id,user_id,device_id,protected_seed,expires_at) VALUES(@id,@u,@d,@seed,@expires)",c,tx);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("d",a.DeviceId);cmd.Parameters.AddWithValue("seed",protector.Protect(seed));cmd.Parameters.AddWithValue("expires",expires.UtcDateTime);await cmd.ExecuteNonQueryAsync(ct);await tx.CommitAsync(ct);return new{id,secret=seed,expiresAt=expires};
    }
    public async Task ConfirmMfa(Actor a,MfaConfirmRequest q,CancellationToken ct)
    {
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);await Bind(c,tx,a,ct);
        // User-first lock order matches login/password/refresh operations.
        await using var user=new NpgsqlCommand("SELECT id FROM auth.app_user WHERE id=@u FOR UPDATE",c,tx);user.Parameters.AddWithValue("u",a.UserId);await user.ExecuteScalarAsync(ct);
        await using var get=new NpgsqlCommand("SELECT protected_seed FROM auth.mfa_pending WHERE id=@id AND user_id=@u AND device_id=@d AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now() FOR UPDATE",c,tx);get.Parameters.AddWithValue("id",q.Id);get.Parameters.AddWithValue("u",a.UserId);get.Parameters.AddWithValue("d",a.DeviceId);var pending=await get.ExecuteScalarAsync(ct) as string??throw new ApiFailure(401,"invalid_mfa_confirmation");var step=Totp.Match(protector.Unprotect(pending),q.Totp,DateTimeOffset.UtcNow);if(step<0)throw new ApiFailure(401,"invalid_mfa_confirmation");
        await using var save=new NpgsqlCommand("UPDATE auth.mfa_pending SET consumed_at=now(),protected_seed=NULL WHERE id=@id; UPDATE auth.session SET refresh_family_id=NULL WHERE id=@s; UPDATE auth.refresh_family SET revoked_at=now() WHERE user_id=@u AND revoked_at IS NULL; UPDATE auth.session SET revoked_at=now() WHERE user_id=@u AND id<>@s AND revoked_at IS NULL; UPDATE auth.app_user SET totp_protected=@seed,last_totp_step=@step,revision=revision+1 WHERE id=@u",c,tx);save.Parameters.AddWithValue("id",q.Id);save.Parameters.AddWithValue("s",a.SessionId);save.Parameters.AddWithValue("u",a.UserId);save.Parameters.AddWithValue("seed",pending);save.Parameters.AddWithValue("step",step);await save.ExecuteNonQueryAsync(ct);await tx.CommitAsync(ct);
    }
    public async Task<object> BackupCodes(Actor a,IdentityStepUpRequest q,CancellationToken ct)
    {
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);await StepUp(c,tx,a,q.CurrentPassword,q.Totp,q.ChallengeId,q.DeviceSignature,ct);
        await using var revoke=new NpgsqlCommand("UPDATE auth.mfa_backup_code SET revoked_at=now() WHERE user_id=@u AND revoked_at IS NULL",c,tx);revoke.Parameters.AddWithValue("u",a.UserId);await revoke.ExecuteNonQueryAsync(ct);var codes=new List<string>();
        for(var i=0;i<10;i++){var bytes=RandomNumberGenerator.GetBytes(20);codes.Add(Base64UrlEncoder.Encode(bytes));await using var cmd=new NpgsqlCommand("INSERT INTO auth.mfa_backup_code(id,user_id,hash) VALUES(@id,@u,@hash)",c,tx);cmd.Parameters.AddWithValue("id",Guid.CreateVersion7());cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("hash",SHA256.HashData(bytes));await cmd.ExecuteNonQueryAsync(ct);}
        await tx.CommitAsync(ct);return new{codes};
    }
    public async Task<object> IssueRecovery(Actor a,RecoveryIssueRequest q,CancellationToken ct)
    {
        if(a.Role!="principal")throw new ApiFailure(403,"principal_required");if(q.UserId==a.UserId||q.UserId==Guid.Empty||q.DeviceId==Guid.Empty)throw new ApiFailure(404,"recovery_unavailable");var key=TaskRules.Decode(q.DevicePublicKey,16384);ValidatePublicKey(key);
        if(q.ConfirmedFingerprint!=Convert.ToBase64String(SHA256.HashData(key)))throw new ApiFailure(400,"physical_fingerprint_confirmation_required");
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);await StepUp(c,tx,a,null,q.Totp,q.ChallengeId,q.DeviceSignature,ct);
        await using var target=new NpgsqlCommand("SELECT id FROM auth.app_user WHERE id=@u AND enabled AND role<>'principal' FOR UPDATE",c,tx);target.Parameters.AddWithValue("u",q.UserId);if(await target.ExecuteScalarAsync(ct) is null)throw new ApiFailure(404,"recovery_unavailable");
        await using var collision=new NpgsqlCommand("SELECT EXISTS(SELECT 1 FROM auth.device WHERE id=@d) OR EXISTS(SELECT 1 FROM auth.organisation WHERE @d=ANY(revoked_devices))",c,tx);collision.Parameters.AddWithValue("d",q.DeviceId);if(await collision.ExecuteScalarAsync(ct) is true)throw new ApiFailure(404,"recovery_unavailable");
        await using var certs=new NpgsqlCommand("SELECT id FROM auth.device WHERE user_id=@u AND mls_credential IS NOT NULL ORDER BY id",c,tx);certs.Parameters.AddWithValue("u",q.UserId);await using var r=await certs.ExecuteReaderAsync(ct);var certified=new List<Guid>();while(await r.ReadAsync(ct))certified.Add(r.GetGuid(0));await r.DisposeAsync();
        if(certified.Count>0&&q.SignedRevocations is null)throw new ApiFailure(403,"signed_revocations_required");if(q.SignedRevocations is not null)await CryptoEnrollmentService.ApplyRevocations(c,tx,TaskRules.Decode(q.SignedRevocations,131072),certified.ToArray(),ct);
        var bytes=RandomNumberGenerator.GetBytes(32);var id=Guid.CreateVersion7();var expires=DateTimeOffset.UtcNow.AddMinutes(10);
        await using var save=new NpgsqlCommand("UPDATE auth.device SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=@u; UPDATE auth.refresh_family SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=@u; UPDATE auth.session SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=@u; UPDATE core.channel SET frozen=true WHERE (task_id,kind) IN(SELECT cd.task_id,cd.channel FROM core.channel_device cd JOIN auth.device d ON d.id=cd.device_id WHERE d.user_id=@u AND cd.removed_at IS NULL); UPDATE core.channel_device SET removed_at=now() WHERE device_id IN(SELECT id FROM auth.device WHERE user_id=@u) AND removed_at IS NULL; UPDATE auth.recovery_ticket SET revoked_at=now() WHERE user_id=@u AND consumed_at IS NULL AND revoked_at IS NULL; INSERT INTO auth.recovery_ticket(id,hash,user_id,device_id,public_key,issued_by,expires_at) VALUES(@id,@hash,@u,@d,@key,@issuer,@expires)",c,tx);save.Parameters.AddWithValue("u",q.UserId);save.Parameters.AddWithValue("id",id);save.Parameters.AddWithValue("hash",SHA256.HashData(bytes));save.Parameters.AddWithValue("d",q.DeviceId);save.Parameters.AddWithValue("key",key);save.Parameters.AddWithValue("issuer",a.UserId);save.Parameters.AddWithValue("expires",expires.UtcDateTime);await save.ExecuteNonQueryAsync(ct);await tx.CommitAsync(ct);return new{id,recoveryToken=Base64UrlEncoder.Encode(bytes),expiresAt=expires};
    }
    public async Task ClaimRecovery(RecoveryClaimRequest q,CancellationToken ct)
    {
        var token=TokenBytes(q.RecoveryToken,32);if(token is null||q.DeviceId==Guid.Empty||q.DeviceSignature.Length>256)throw new ApiFailure(401,"invalid_recovery");CheckPassword(q.NewPassword);Totp.Decode(q.NewTotpSecret);var step=Totp.Match(q.NewTotpSecret,q.NewTotp,DateTimeOffset.UtcNow);if(step<0)throw new ApiFailure(401,"invalid_recovery");
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);var hash=SHA256.HashData(token);
        await using var find=new NpgsqlCommand("SELECT user_id FROM auth.recovery_ticket WHERE hash=@hash AND device_id=@d",c,tx);find.Parameters.AddWithValue("hash",hash);find.Parameters.AddWithValue("d",q.DeviceId);var user=await find.ExecuteScalarAsync(ct) as Guid? ??throw new ApiFailure(401,"invalid_recovery");
        await using var lockUser=new NpgsqlCommand("SELECT id FROM auth.app_user WHERE id=@u AND enabled AND role<>'principal' FOR UPDATE",c,tx);lockUser.Parameters.AddWithValue("u",user);if(await lockUser.ExecuteScalarAsync(ct) is null)throw new ApiFailure(401,"invalid_recovery");
        await using var get=new NpgsqlCommand("SELECT id,public_key,issued_by FROM auth.recovery_ticket WHERE hash=@hash AND device_id=@d AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now() FOR UPDATE",c,tx);get.Parameters.AddWithValue("hash",hash);get.Parameters.AddWithValue("d",q.DeviceId);await using var r=await get.ExecuteReaderAsync(ct);if(!await r.ReadAsync(ct))throw new ApiFailure(401,"invalid_recovery");var id=r.GetGuid(0);var key=r.GetFieldValue<byte[]>(1);var issuer=r.GetGuid(2);await r.DisposeAsync();
        await using var challenge=new NpgsqlCommand("UPDATE auth.device_challenge SET consumed_at=now() WHERE id=@id AND device_id=@d AND consumed_at IS NULL AND expires_at>now() RETURNING challenge",c,tx);challenge.Parameters.AddWithValue("id",q.ChallengeId);challenge.Parameters.AddWithValue("d",q.DeviceId);var nonce=await challenge.ExecuteScalarAsync(ct) as byte[];
        if(nonce is null||!VerifyDevice(key,nonce,q.DeviceSignature)){await tx.CommitAsync(ct);throw new ApiFailure(401,"invalid_recovery");}
        await using var save=new NpgsqlCommand("UPDATE auth.recovery_ticket SET consumed_at=now() WHERE id=@id; UPDATE auth.refresh_family SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=@u; UPDATE auth.session SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=@u; INSERT INTO auth.device(id,user_id,credential,approved_at,approved_by) VALUES(@d,@u,@key,now(),@issuer); UPDATE auth.app_user SET password_hash=@password,totp_protected=@seed,last_totp_step=@step,failed_logins=0,locked_until=NULL,revision=revision+1 WHERE id=@u",c,tx);save.Parameters.AddWithValue("id",id);save.Parameters.AddWithValue("u",user);save.Parameters.AddWithValue("d",q.DeviceId);save.Parameters.AddWithValue("key",key);save.Parameters.AddWithValue("issuer",issuer);save.Parameters.AddWithValue("password",hasher.HashPassword("",q.NewPassword));save.Parameters.AddWithValue("seed",protector.Protect(q.NewTotpSecret));save.Parameters.AddWithValue("step",step);await save.ExecuteNonQueryAsync(ct);await tx.CommitAsync(ct);
    }
}
