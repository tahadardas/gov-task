using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using NpgsqlTypes;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Auth;
public sealed record LoginSession(Guid UserId,Guid DeviceId,Guid SessionId,string Role,DateTimeOffset ExpiresAt,string? RefreshToken = null,DateTimeOffset? RefreshExpiresAt = null);
public sealed partial class IdentityService : IDisposable
{
    private readonly NpgsqlDataSource source;
    private readonly IDataProtector protector;
    private readonly PasswordHasher<string> hasher=new(Microsoft.Extensions.Options.Options.Create(new PasswordHasherOptions{IterationCount=600_000}));
    private readonly byte[] key;
    private readonly string dummyHash;
    private readonly int refreshHours;
    public IdentityService(IConfiguration config,IDataProtectionProvider dp)
    {
        source=NpgsqlDataSource.Create(config.GetConnectionString("IdentityDb")??throw new InvalidOperationException("IdentityDb is required."));
        refreshHours=config.GetValue<int?>("Security:RefreshHours")??8;if(refreshHours is <1 or >24)throw new InvalidOperationException("Security:RefreshHours must be 1..24.");
        protector=dp.CreateProtector("GovTask.Identity.Totp.v1");
        key=Convert.FromBase64String(config["Jwt:Key"]??throw new InvalidOperationException("Jwt:Key required."));
        dummyHash=hasher.HashPassword("dummy",Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
    }
    public async Task<object> Challenge(Guid device,CancellationToken ct)
    {
        if(device==Guid.Empty)throw new ApiFailure(400,"invalid_device");
        var id=Guid.CreateVersion7();var challenge=RandomNumberGenerator.GetBytes(32);
        await using var cmd=source.CreateCommand("INSERT INTO auth.device_challenge(id,device_id,challenge,expires_at) VALUES(@id,@d,@bytes,now()+interval '2 minutes')");
        cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("d",device);cmd.Parameters.AddWithValue("bytes",challenge);await cmd.ExecuteNonQueryAsync(ct);
        return new{id,challenge=Convert.ToBase64String(challenge)};
    }
    public async Task<LoginSession> Login(LoginRequest q,CancellationToken ct)
    {
        if(q.UserName.Length is <3 or >100||q.Password.Length is <1 or >256||(q.BackupCode is null?q.Totp.Length!=6:q.Totp.Length!=0)||q.DeviceSignature.Length>256)throw new ApiFailure(401,"invalid_credentials");
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("SELECT id,password_hash,totp_protected,role,enabled,failed_logins,locked_until,last_totp_step FROM auth.app_user WHERE user_name=@name FOR UPDATE",c,tx);cmd.Parameters.AddWithValue("name",q.UserName.Trim().ToLowerInvariant());
        await using var rd=await cmd.ExecuteReaderAsync(ct);
        if(!await rd.ReadAsync(ct))
        {await rd.DisposeAsync();hasher.VerifyHashedPassword("dummy",dummyHash,q.Password);throw new ApiFailure(401,"invalid_credentials");}
        var u=rd.GetGuid(0);var password=rd.GetString(1);var seed=rd.GetString(2);var role=rd.GetString(3);var enabled=rd.GetBoolean(4);var fails=rd.GetInt32(5);var locked=!rd.IsDBNull(6)&&rd.GetDateTime(6)>DateTime.UtcNow;var lastStep=rd.GetInt64(7);await rd.DisposeAsync();
        var ok=hasher.VerifyHashedPassword(q.UserName,password,q.Password)!=PasswordVerificationResult.Failed;
        var step=Totp.Match(protector.Unprotect(seed),q.Totp,DateTimeOffset.UtcNow);
        await using var device=new NpgsqlCommand("SELECT credential FROM auth.device WHERE id=@d AND user_id=@u AND approved_at IS NOT NULL AND revoked_at IS NULL",c,tx);device.Parameters.AddWithValue("d",q.DeviceId);device.Parameters.AddWithValue("u",u);var publicKey=await device.ExecuteScalarAsync(ct) as byte[];
        await using var challenge=new NpgsqlCommand("UPDATE auth.device_challenge SET consumed_at=now() WHERE id=@id AND device_id=@d AND expires_at>now() AND consumed_at IS NULL RETURNING challenge",c,tx);challenge.Parameters.AddWithValue("id",q.ChallengeId);challenge.Parameters.AddWithValue("d",q.DeviceId);var nonce=await challenge.ExecuteScalarAsync(ct) as byte[];
        var deviceOk=publicKey is not null&&nonce is not null&&VerifyDevice(publicKey,nonce,q.DeviceSignature);
        var mfaOk=q.BackupCode is null?step>lastStep:ok&&enabled&&!locked&&deviceOk&&await ConsumeBackupCode(c,tx,u,q.BackupCode,ct);
        if(!ok||!enabled||locked||!mfaOk||!deviceOk)
        {
            await using var fail=new NpgsqlCommand("UPDATE auth.app_user SET failed_logins=failed_logins+1,locked_until=CASE WHEN @fails>=4 THEN now()+interval '10 minutes' ELSE locked_until END WHERE id=@u",c,tx);fail.Parameters.AddWithValue("fails",fails);fail.Parameters.AddWithValue("u",u);await fail.ExecuteNonQueryAsync(ct);await tx.CommitAsync(ct);throw new ApiFailure(401,"invalid_credentials");
        }
        var login=new LoginSession(u,q.DeviceId,Guid.CreateVersion7(),role,DateTimeOffset.UtcNow.AddMinutes(15));
        await using var save=new NpgsqlCommand("UPDATE auth.app_user SET failed_logins=0,locked_until=NULL,last_totp_step=@step WHERE id=@u",c,tx);save.Parameters.AddWithValue("step",q.BackupCode is null?step:lastStep);save.Parameters.AddWithValue("u",u);await save.ExecuteNonQueryAsync(ct);login=await StartRefresh(c,tx,login,q.Client,ct);await tx.CommitAsync(ct);return login;
    }
    public ClaimsPrincipal Principal(LoginSession s)=>new(new ClaimsIdentity(new[]{new Claim(ClaimTypes.NameIdentifier,s.UserId.ToString()),new Claim("device_id",s.DeviceId.ToString()),new Claim("session_id",s.SessionId.ToString()),new Claim(ClaimTypes.Role,s.Role)},"web"));
    public string Token(LoginSession s)
    {
        var jwt=new JwtSecurityToken("gov-task","gov-task-clients",Principal(s).Claims,DateTime.UtcNow,s.ExpiresAt.UtcDateTime,new SigningCredentials(new SymmetricSecurityKey(key),SecurityAlgorithms.HmacSha256));return new JwtSecurityTokenHandler().WriteToken(jwt);
    }
    public async Task<bool> Validate(ClaimsPrincipal p,CancellationToken ct)
    {
        Actor a;try{a=Actor.From(p);}catch(ApiFailure){return false;}
        await using var cmd=source.CreateCommand("SELECT u.role FROM auth.session s JOIN auth.app_user u ON u.id=s.user_id JOIN auth.device d ON d.id=s.device_id WHERE s.id=@s AND s.user_id=@u AND s.device_id=@d AND s.expires_at>now() AND s.revoked_at IS NULL AND u.enabled AND d.revoked_at IS NULL AND d.approved_at IS NOT NULL");cmd.Parameters.AddWithValue("s",a.SessionId);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("d",a.DeviceId);return await cmd.ExecuteScalarAsync(ct) is string role&&role==a.Role;
    }
    public async Task Logout(Actor a,CancellationToken ct)
    {await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);await Bind(c,tx,a,ct);await using var cmd=new NpgsqlCommand("UPDATE auth.session SET revoked_at=now() WHERE id=@s AND user_id=@u",c,tx);cmd.Parameters.AddWithValue("s",a.SessionId);cmd.Parameters.AddWithValue("u",a.UserId);await cmd.ExecuteNonQueryAsync(ct);await tx.CommitAsync(ct);}
    public async Task<Guid> Provision(ProvisionUserRequest q,Actor? actor,bool bootstrap,CancellationToken ct)
    {
        if(!bootstrap&&(actor is null||!actor.Manager))throw new ApiFailure(403,"manager_required");
        if(q.Role is not("principal" or "manager" or "employee" or "technical")||!bootstrap&&q.Role=="principal"&&actor?.Role!="principal")throw new ApiFailure(403,"invalid_role");
        if(q.UserName.Length is <3 or >100||q.DisplayName.Length is <1 or >150||q.DeviceId==Guid.Empty)throw new ApiFailure(400,"invalid_user");
        CheckPassword(q.Password);Totp.Decode(q.TotpSecret);var publicKey=TaskRules.Decode(q.DevicePublicKey,16384);ValidatePublicKey(publicKey);
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);
        if(actor is not null)await Bind(c,tx,actor,ct);
        await using var l=new NpgsqlCommand("SELECT pg_advisory_xact_lock(864201)",c,tx);await l.ExecuteScalarAsync(ct);
        if(bootstrap){await using var count=new NpgsqlCommand("SELECT count(*) FROM auth.app_user",c,tx);if((long)(await count.ExecuteScalarAsync(ct))! !=0)throw new ApiFailure(409,"bootstrap_already_completed");if(q.Role!="principal")throw new ApiFailure(400,"principal_required");}
        var id=Guid.CreateVersion7();
        await using var cmd=new NpgsqlCommand("INSERT INTO auth.app_user(id,user_name,display_name,password_hash,totp_protected,role) VALUES(@u,@name,@display,@hash,@seed,@role); INSERT INTO auth.device(id,user_id,credential,approved_at,approved_by) VALUES(@d,@u,@key,now(),@approver)",c,tx);
        cmd.Parameters.AddWithValue("u",id);cmd.Parameters.AddWithValue("name",q.UserName.Trim().ToLowerInvariant());cmd.Parameters.AddWithValue("display",q.DisplayName);cmd.Parameters.AddWithValue("hash",hasher.HashPassword(q.UserName,q.Password));cmd.Parameters.AddWithValue("seed",protector.Protect(q.TotpSecret));cmd.Parameters.AddWithValue("role",q.Role);cmd.Parameters.AddWithValue("d",q.DeviceId);cmd.Parameters.AddWithValue("key",publicKey);cmd.Parameters.AddWithValue("approver",actor?.UserId??id);await cmd.ExecuteNonQueryAsync(ct);await tx.CommitAsync(ct);return id;
    }
    public async Task<object> Users(Actor a,CancellationToken ct)
    {
        if(!a.Manager)throw new ApiFailure(403,"manager_required");await using var cmd=source.CreateCommand("SELECT id,user_name,display_name,role,enabled,revision FROM auth.app_user ORDER BY user_name LIMIT 100");await using var rd=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await rd.ReadAsync(ct))items.Add(new{id=rd.GetGuid(0),userName=rd.GetString(1),displayName=rd.GetString(2),role=rd.GetString(3),enabled=rd.GetBoolean(4),revision=rd.GetInt64(5)});return new{items};
    }
    public async Task UpdateDeviceMetadata(Actor a,DeviceMetadataRequest q,CancellationToken ct)
    {
        if(q.Platform is not("unknown" or "web" or "android")||q.DeviceType is not("unknown" or "browser" or "phone" or "tablet" or "desktop" or "other"))throw new ApiFailure(400,"invalid_device_metadata");
        static string? Value(string? value,int max){if(string.IsNullOrWhiteSpace(value))return null;var result=value.Trim();if(result.Length>max||result.Any(char.IsControl))throw new ApiFailure(400,"invalid_device_metadata");return result;}
        var manufacturer=Value(q.Manufacturer,100);var model=Value(q.Model,150);var osName=Value(q.OsName,64);var osVersion=Value(q.OsVersion,64);var appVersion=Value(q.AppVersion,64);var browserName=Value(q.BrowserName,64);var browserVersion=Value(q.BrowserVersion,64);
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);await Bind(c,tx,a,ct);
        await using var cmd=new NpgsqlCommand("UPDATE auth.device SET platform=@platform,device_type=@type,manufacturer=@manufacturer,model=@model,os_name=@os,os_version=@osv,app_version=@app,browser_name=@browser,browser_version=@browserv,last_seen_at=now(),metadata_updated_at=now() WHERE id=@d AND user_id=@u AND revoked_at IS NULL AND approved_at IS NOT NULL",c,tx);
        cmd.Parameters.AddWithValue("platform",q.Platform);cmd.Parameters.AddWithValue("type",q.DeviceType);void AddText(string name,string? value)=>cmd.Parameters.Add(new NpgsqlParameter(name,NpgsqlDbType.Text){Value=(object?)value??DBNull.Value});AddText("manufacturer",manufacturer);AddText("model",model);AddText("os",osName);AddText("osv",osVersion);AddText("app",appVersion);AddText("browser",browserName);AddText("browserv",browserVersion);cmd.Parameters.AddWithValue("d",a.DeviceId);cmd.Parameters.AddWithValue("u",a.UserId);
        if(await cmd.ExecuteNonQueryAsync(ct)!=1)throw new ApiFailure(404,"device_not_found");await tx.CommitAsync(ct);
    }
    public async Task<object> Devices(Actor a,CancellationToken ct,bool mayManage = false)
    {
        await using var cmd=source.CreateCommand("SELECT id,user_id,approved_at,revoked_at,managed,platform,device_type,manufacturer,model,os_name,os_version,app_version,browser_name,browser_version,last_seen_at,metadata_updated_at FROM auth.device WHERE @manager OR user_id=@u ORDER BY coalesce(last_seen_at,approved_at) DESC NULLS LAST,id LIMIT 100");cmd.Parameters.AddWithValue("manager",a.Manager&&mayManage);cmd.Parameters.AddWithValue("u",a.UserId);await using var rd=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await rd.ReadAsync(ct))items.Add(new{id=rd.GetGuid(0),userId=rd.GetGuid(1),approved=!rd.IsDBNull(2),revoked=!rd.IsDBNull(3),managed=rd.GetBoolean(4),platform=rd.GetString(5),deviceType=rd.GetString(6),manufacturer=rd.IsDBNull(7)?null:rd.GetString(7),model=rd.IsDBNull(8)?null:rd.GetString(8),osName=rd.IsDBNull(9)?null:rd.GetString(9),osVersion=rd.IsDBNull(10)?null:rd.GetString(10),appVersion=rd.IsDBNull(11)?null:rd.GetString(11),browserName=rd.IsDBNull(12)?null:rd.GetString(12),browserVersion=rd.IsDBNull(13)?null:rd.GetString(13),lastSeenAt=rd.IsDBNull(14)?null:rd.GetDateTime(14).ToUniversalTime().ToString("O"),metadataUpdatedAt=rd.IsDBNull(15)?null:rd.GetDateTime(15).ToUniversalTime().ToString("O")});return new{items};
    }
    public async Task Approve(Actor a,ApproveDeviceRequest q,CancellationToken ct)
    {
        if(!a.Manager)throw new ApiFailure(403,"manager_required");var bytes=TaskRules.Decode(q.DevicePublicKey,16384);ValidatePublicKey(bytes);
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);await Bind(c,tx,a,ct);
        await using var cmd=new NpgsqlCommand("INSERT INTO auth.device(id,user_id,credential,approved_at,approved_by) SELECT @d,id,@key,now(),@a FROM auth.app_user WHERE id=@u AND enabled AND (role NOT IN('principal','manager') OR @principal)",c,tx);cmd.Parameters.AddWithValue("d",q.DeviceId);cmd.Parameters.AddWithValue("u",q.UserId);cmd.Parameters.AddWithValue("key",bytes);cmd.Parameters.AddWithValue("a",a.UserId);cmd.Parameters.AddWithValue("principal",a.Role=="principal");if(await cmd.ExecuteNonQueryAsync(ct)!=1)throw new ApiFailure(403,"principal_approval_required");await tx.CommitAsync(ct);
    }
    public async Task Revoke(Actor a,Guid device,CancellationToken ct,bool mayManage = false)
    {
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);
        await Bind(c,tx,a,ct);
        await using var certified=new NpgsqlCommand("SELECT d.mls_credential IS NOT NULL FROM auth.device d JOIN auth.app_user u ON u.id=d.user_id WHERE d.id=@d AND (@manager OR d.user_id=@u) AND (d.user_id=@u OR u.role NOT IN('principal','manager') OR @principal) FOR UPDATE OF d",c,tx);certified.Parameters.AddWithValue("d",device);certified.Parameters.AddWithValue("manager",a.Manager&&mayManage);certified.Parameters.AddWithValue("u",a.UserId);certified.Parameters.AddWithValue("principal",a.Role=="principal");var isCertified=await certified.ExecuteScalarAsync(ct);if(isCertified is null)throw new ApiFailure(404,"device_not_found");
        await using var governance=new NpgsqlCommand("SELECT auth.governance_blocks_revocation(@devices,NULL)",c,tx);governance.Parameters.AddWithValue("devices",new[]{device});if(await governance.ExecuteScalarAsync(ct) is true)throw new ApiFailure(409,"last_principal_governance_required");
        await using var principalScope=new NpgsqlCommand("SELECT auth.principal_governance_targeted(@devices,NULL)",c,tx);principalScope.Parameters.AddWithValue("devices",new[]{device});if(await principalScope.ExecuteScalarAsync(ct) is true)throw new ApiFailure(409,"principal_governance_required");
        if(isCertified is true)throw new ApiFailure(403,"signed_revocations_required");
        await using var cmd=new NpgsqlCommand("UPDATE auth.device SET revoked_at=now() WHERE id=@d AND (@manager OR user_id=@u) RETURNING id",c,tx);cmd.Parameters.AddWithValue("d",device);cmd.Parameters.AddWithValue("manager",a.Manager&&mayManage);cmd.Parameters.AddWithValue("u",a.UserId);if(await cmd.ExecuteScalarAsync(ct) is null)throw new ApiFailure(404,"device_not_found");
        await using var revoke=new NpgsqlCommand("UPDATE auth.session SET revoked_at=now() WHERE device_id=@d; UPDATE core.channel SET frozen=true WHERE (task_id,kind) IN(SELECT task_id,channel FROM core.channel_device WHERE device_id=@d AND removed_at IS NULL); UPDATE core.channel_device SET removed_at=now() WHERE device_id=@d AND removed_at IS NULL",c,tx);revoke.Parameters.AddWithValue("d",device);await revoke.ExecuteNonQueryAsync(ct);await tx.CommitAsync(ct);
    }
    public async Task Enable(Actor a,Guid user,bool enabled,CancellationToken ct)
    {
        if(!a.Manager||user==a.UserId)throw new ApiFailure(403,"forbidden");
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);
        await Bind(c,tx,a,ct);
        if(!enabled){await using var eligible=new NpgsqlCommand("SELECT role FROM auth.app_user WHERE id=@u AND (role NOT IN('principal','manager') OR @principal) FOR UPDATE",c,tx);eligible.Parameters.AddWithValue("u",user);eligible.Parameters.AddWithValue("principal",a.Role=="principal");var targetRole=await eligible.ExecuteScalarAsync(ct) as string??throw new ApiFailure(404,"user_not_found");if(targetRole=="principal")throw new ApiFailure(409,"principal_governance_required");await using var governance=new NpgsqlCommand("SELECT auth.governance_blocks_revocation(@devices,@user)",c,tx);governance.Parameters.AddWithValue("devices",Array.Empty<Guid>());governance.Parameters.AddWithValue("user",user);if(await governance.ExecuteScalarAsync(ct) is true)throw new ApiFailure(409,"last_principal_governance_required");}
        await using var cmd=new NpgsqlCommand("UPDATE auth.app_user SET enabled=@enabled,revision=revision+1 WHERE id=@u AND (role NOT IN ('principal','manager') OR @principal) RETURNING id",c,tx);cmd.Parameters.AddWithValue("enabled",enabled);cmd.Parameters.AddWithValue("u",user);cmd.Parameters.AddWithValue("principal",a.Role=="principal");if(await cmd.ExecuteScalarAsync(ct) is null)throw new ApiFailure(404,"user_not_found");
        if(!enabled){await using var r=new NpgsqlCommand("UPDATE auth.session SET revoked_at=now() WHERE user_id=@u; UPDATE core.channel SET frozen=true WHERE (task_id,kind) IN(SELECT cd.task_id,cd.channel FROM core.channel_device cd JOIN auth.device d ON d.id=cd.device_id WHERE d.user_id=@u AND cd.removed_at IS NULL); UPDATE core.channel_device SET removed_at=now() WHERE device_id IN(SELECT id FROM auth.device WHERE user_id=@u)",c,tx);r.Parameters.AddWithValue("u",user);await r.ExecuteNonQueryAsync(ct);}await tx.CommitAsync(ct);
    }
    public async Task ChangePassword(Actor a,ChangePasswordRequest q,CancellationToken ct)
    {
        CheckPassword(q.NewPassword);await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);
        await Bind(c,tx,a,ct);
        await using var cmd=new NpgsqlCommand("SELECT password_hash,totp_protected,last_totp_step FROM auth.app_user WHERE id=@u FOR UPDATE",c,tx);cmd.Parameters.AddWithValue("u",a.UserId);await using var rd=await cmd.ExecuteReaderAsync(ct);if(!await rd.ReadAsync(ct))throw new ApiFailure(401,"invalid_session");var hash=rd.GetString(0);var seed=rd.GetString(1);var last=rd.GetInt64(2);await rd.DisposeAsync();var step=Totp.Match(protector.Unprotect(seed),q.Totp,DateTimeOffset.UtcNow);if(hasher.VerifyHashedPassword("",hash,q.CurrentPassword)==PasswordVerificationResult.Failed||step<=last)throw new ApiFailure(401,"invalid_credentials");
        await using var save=new NpgsqlCommand("UPDATE auth.app_user SET password_hash=@hash,last_totp_step=@step,revision=revision+1 WHERE id=@u; UPDATE auth.session SET revoked_at=now() WHERE user_id=@u",c,tx);save.Parameters.AddWithValue("hash",hasher.HashPassword("",q.NewPassword));save.Parameters.AddWithValue("step",step);save.Parameters.AddWithValue("u",a.UserId);await save.ExecuteNonQueryAsync(ct);await tx.CommitAsync(ct);
    }
    private static void CheckPassword(string p){if(p.Length is <14 or >256)throw new ApiFailure(400,"password_length_14_256_required");}
    private static async Task Bind(NpgsqlConnection c,NpgsqlTransaction tx,Actor a,CancellationToken ct)
    {await using var cmd=new NpgsqlCommand("SELECT auth.bind_session(@u,@d,@s)",c,tx);cmd.Parameters.AddWithValue("u",a.UserId);cmd.Parameters.AddWithValue("d",a.DeviceId);cmd.Parameters.AddWithValue("s",a.SessionId);await cmd.ExecuteScalarAsync(ct);}
    private static void ValidatePublicKey(byte[] bytes){try{using var ec=ECDsa.Create();ec.ImportSubjectPublicKeyInfo(bytes,out var read);if(read!=bytes.Length||ec.KeySize!=256||ec.ExportParameters(false).Curve.Oid.Value!="1.2.840.10045.3.1.7")throw new CryptographicException();}catch(CryptographicException){throw new ApiFailure(400,"p256_device_key_required");}}
    private static bool VerifyDevice(byte[] key,byte[] challenge,string signature){try{using var ec=ECDsa.Create();ec.ImportSubjectPublicKeyInfo(key,out _);return ec.VerifyData(challenge,Convert.FromBase64String(signature),HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence);}catch(Exception e)when(e is CryptographicException or FormatException){return false;}}
    public void Dispose()=>source.Dispose();
}
public static class Totp
{
    public static byte[] Decode(string secret)
    {
        if(secret.Length is <32 or >128)throw new ApiFailure(400,"invalid_totp_secret");var bits=0;var value=0;var bytes=new List<byte>();foreach(var c in secret.ToUpperInvariant()){var n="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".IndexOf(c);if(n<0)throw new ApiFailure(400,"invalid_totp_secret");value=(value<<5)|n;bits+=5;if(bits>=8){bits-=8;bytes.Add((byte)(value>>bits));value&=(1<<bits)-1;}}return bytes.ToArray();
    }
    public static long Match(string secret,string code,DateTimeOffset now)
    {
        if(code.Length!=6||code.Any(c=>c<'0'||c>'9'))return -1;var key=Decode(secret);var step=now.ToUnixTimeSeconds()/30;
        Span<byte> counter=stackalloc byte[8];
        for(var offset=-1;offset<=1;offset++){var n=step+offset;System.Buffers.Binary.BinaryPrimitives.WriteInt64BigEndian(counter,n);var digest=HMACSHA1.HashData(key,counter);var i=digest[^1]&15;var number=((digest[i]&127)<<24|digest[i+1]<<16|digest[i+2]<<8|digest[i+3])%1_000_000;var actual=number.ToString("D6");if(CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(actual),Encoding.ASCII.GetBytes(code)))return n;}return -1;
    }
}
