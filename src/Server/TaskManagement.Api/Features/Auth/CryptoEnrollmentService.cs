using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Npgsql;
using NpgsqlTypes;
using Org.BouncyCastle.Math.EC.Rfc8032;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Auth;

public sealed record AuthorityRequest(string PublicKey);
public sealed record CryptoIdentityRequest(string MlsPublicKey);
public sealed record CryptoApproveRequest(string Credential);
public sealed record CryptoRevocationsRequest(string SignedRevocations);

public static class CryptoEnrollmentEndpoints
{
    public static IEndpointRouteBuilder MapCryptoEnrollmentEndpoints(this IEndpointRouteBuilder routes)
    {
        var g=routes.MapGroup("/api/v1/auth/crypto").RequireAuthorization();
        g.MapGet("/authority",async(HttpContext h,CryptoEnrollmentService s,CancellationToken ct)=>Results.Ok(await s.Authority(Actor.From(h.User),ct)));
        g.MapPost("/authority",async(AuthorityRequest q,HttpContext h,CryptoEnrollmentService s,CancellationToken ct)=>{await s.Pin(Actor.From(h.User),q,ct);return Results.NoContent();});
        g.MapGet("/identity",async(HttpContext h,CryptoEnrollmentService s,CancellationToken ct)=>Results.Ok(await s.Identity(Actor.From(h.User),ct)));
        g.MapPost("/identity",async(CryptoIdentityRequest q,HttpContext h,CryptoEnrollmentService s,CancellationToken ct)=>{await s.Request(Actor.From(h.User),q,ct);return Results.NoContent();});
        g.MapGet("/requests",async(HttpContext h,CryptoEnrollmentService s,CancellationToken ct)=>Results.Ok(await s.Requests(Actor.From(h.User),ct)));
        g.MapPost("/devices/{deviceId:guid}/approve",async(Guid deviceId,CryptoApproveRequest q,HttpContext h,CryptoEnrollmentService s,CancellationToken ct)=>{await s.Approve(Actor.From(h.User),deviceId,q,ct);return Results.NoContent();});
        g.MapPost("/revocations",async(CryptoRevocationsRequest q,HttpContext h,CryptoEnrollmentService s,CancellationToken ct)=>{await s.Revoke(Actor.From(h.User),q,ct);return Results.NoContent();});
        return routes;
    }
}

// This service has only the isolated identity account; all operations bind a real live session.
public sealed class CryptoEnrollmentService(IConfiguration config) : IDisposable
{
    private readonly NpgsqlDataSource source=NpgsqlDataSource.Create(config.GetConnectionString("IdentityDb")!);
    private async Task<T> Run<T>(Actor a,Func<NpgsqlConnection,NpgsqlTransaction,Task<T>> work,CancellationToken ct)
    {
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);
        await using var bind=new NpgsqlCommand("SELECT auth.bind_session(@u,@d,@s)",c,tx);bind.Parameters.AddWithValue("u",a.UserId);bind.Parameters.AddWithValue("d",a.DeviceId);bind.Parameters.AddWithValue("s",a.SessionId);await bind.ExecuteScalarAsync(ct);
        var result=await work(c,tx);await tx.CommitAsync(ct);return result;
    }
    private static void Principal(Actor a){if(a.Role!="principal")throw new ApiFailure(403,"principal_required");}
    private static string? B64(NpgsqlDataReader r,int i)=>r.IsDBNull(i)?null:Convert.ToBase64String(r.GetFieldValue<byte[]>(i));
    private static byte[] Key(string s){var b=TaskRules.Decode(s,32);if(b.Length!=32)throw new ApiFailure(400,"public_key_32_required");return b;}
    public Task<object> Authority(Actor a,CancellationToken ct)=>Run<object>(a,async(c,tx)=>{
        await using var cmd=new NpgsqlCommand("SELECT public_key,revocation_sequence,signed_revocations FROM auth.organisation",c,tx);await using var r=await cmd.ExecuteReaderAsync(ct);await r.ReadAsync(ct);return new{publicKey=B64(r,0),revocationSequence=r.GetInt64(1),signedRevocations=B64(r,2)};
    },ct);
    public Task<bool> Pin(Actor a,AuthorityRequest q,CancellationToken ct)
    {
        Principal(a);var key=Key(q.PublicKey);if(!Ed25519.ValidatePublicKeyFull(key,0))throw new ApiFailure(400,"invalid_authority_key");
        return Run(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("UPDATE auth.organisation SET public_key=@key",c,tx);cmd.Parameters.AddWithValue("key",key);await cmd.ExecuteNonQueryAsync(ct);return true;},ct);
    }
    public Task<object> Identity(Actor a,CancellationToken ct)=>Run<object>(a,async(c,tx)=>{
        await using var cmd=new NpgsqlCommand("SELECT d.requested_mls_public_key,d.mls_credential,o.public_key,o.revocation_sequence,o.signed_revocations FROM auth.device d CROSS JOIN auth.organisation o WHERE d.id=@d AND d.user_id=@u",c,tx);cmd.Parameters.AddWithValue("d",a.DeviceId);cmd.Parameters.AddWithValue("u",a.UserId);await using var r=await cmd.ExecuteReaderAsync(ct);if(!await r.ReadAsync(ct))throw new ApiFailure(404,"device_not_found");return new{mlsPublicKey=B64(r,0),credential=B64(r,1),publicKey=B64(r,2),revocationSequence=r.GetInt64(3),signedRevocations=B64(r,4)};
    },ct);
    public Task<bool> Request(Actor a,CryptoIdentityRequest q,CancellationToken ct)
    {
        var key=Key(q.MlsPublicKey);if(!Ed25519.ValidatePublicKeyFull(key,0))throw new ApiFailure(400,"invalid_mls_key");return Run(a,async(c,tx)=>{
            await using var cmd=new NpgsqlCommand("UPDATE auth.device SET requested_mls_public_key=@key WHERE id=@d AND user_id=@u AND approved_at IS NOT NULL AND revoked_at IS NULL AND (mls_credential IS NULL OR requested_mls_public_key=@key)",c,tx);cmd.Parameters.AddWithValue("key",key);cmd.Parameters.AddWithValue("d",a.DeviceId);cmd.Parameters.AddWithValue("u",a.UserId);if(await cmd.ExecuteNonQueryAsync(ct)!=1)throw new ApiFailure(409,"certified_identity_immutable");return true;
        },ct);
    }
    public Task<object> Requests(Actor a,CancellationToken ct)
    {
        Principal(a);return Run<object>(a,async(c,tx)=>{
            await using var cmd=new NpgsqlCommand("SELECT d.id,u.id,u.user_name,u.role,d.managed,d.credential,d.requested_mls_public_key,d.mls_credential FROM auth.device d JOIN auth.app_user u ON u.id=d.user_id WHERE u.enabled AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL AND d.requested_mls_public_key IS NOT NULL ORDER BY d.id LIMIT 100",c,tx);await using var r=await cmd.ExecuteReaderAsync(ct);var items=new List<object>();while(await r.ReadAsync(ct))items.Add(new{deviceId=r.GetGuid(0),userId=r.GetGuid(1),userName=r.GetString(2),role=r.GetString(3),managed=r.GetBoolean(4),authPublicKey=B64(r,5),mlsPublicKey=B64(r,6),credential=B64(r,7)});return new{items};
        },ct);
    }
    private static JsonDocument Strict(byte[] bytes,params string[] fields)
    {
        var doc=JsonDocument.Parse(bytes,new JsonDocumentOptions{MaxDepth=8});var root=doc.RootElement;
        if(root.ValueKind!=JsonValueKind.Object)throw new ApiFailure(400,"malformed_signed_payload");var names=root.EnumerateObject().Select(x=>x.Name).ToArray();
        if(names.Length!=fields.Length||names.Distinct().Count()!=names.Length||names.Except(fields).Any())throw new ApiFailure(400,"malformed_signed_payload");return doc;
    }
    private static JsonDocument Verify(byte[] key,byte[] signed,string context,params string[] fields)
    {
        using var envelope=Strict(signed,"p","s");var payload=TaskRules.Decode(envelope.RootElement.GetProperty("p").GetString(),65536);var sig=TaskRules.Decode(envelope.RootElement.GetProperty("s").GetString(),64);var prefix=Encoding.UTF8.GetBytes(context);var msg=new byte[prefix.Length+payload.Length];prefix.CopyTo(msg,0);payload.CopyTo(msg,prefix.Length);
        if(sig.Length!=64||!Ed25519.ValidatePublicKeyFull(key,0)||!Ed25519.Verify(sig,0,key,0,msg,0,msg.Length))throw new ApiFailure(403,"untrusted_signature");return Strict(payload,fields);
    }
    public Task<bool> Approve(Actor a,Guid device,CryptoApproveRequest q,CancellationToken ct)
    {
        Principal(a);var signed=TaskRules.Decode(q.Credential,131072);return Run(a,async(c,tx)=>{
            await using var authority=new NpgsqlCommand("SELECT public_key FROM auth.organisation FOR UPDATE",c,tx);var key=await authority.ExecuteScalarAsync(ct) as byte[]??throw new ApiFailure(409,"authority_not_initialized");
            try{
                using var cert=Verify(key,signed,"tm-device-cert-v1\0","device_id","user_id","username","admin","managed","mls_key","auth_key","issued_at","expires_at");var p=cert.RootElement;
                await using var get=new NpgsqlCommand("SELECT u.id,u.user_name,u.role,d.managed,d.requested_mls_public_key,d.credential FROM auth.device d JOIN auth.app_user u ON u.id=d.user_id WHERE d.id=@d AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL AND u.enabled AND NOT EXISTS(SELECT 1 FROM auth.organisation WHERE @d=ANY(revoked_devices)) FOR UPDATE OF d",c,tx);get.Parameters.AddWithValue("d",device);await using var r=await get.ExecuteReaderAsync(ct);if(!await r.ReadAsync(ct)||r.IsDBNull(4))throw new ApiFailure(400,"identity_request_required");
                var issued=p.GetProperty("issued_at").GetInt64();var expires=p.GetProperty("expires_at").GetInt64();var now=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                if(p.GetProperty("device_id").GetString()!=device.ToString()||p.GetProperty("user_id").GetString()!=r.GetGuid(0).ToString()||p.GetProperty("username").GetString()!=r.GetString(1)||p.GetProperty("admin").GetBoolean()!=(r.GetString(2) is "principal" or "manager")||p.GetProperty("managed").GetBoolean()!=r.GetBoolean(3)||!CryptographicOperations.FixedTimeEquals(Key(p.GetProperty("mls_key").GetString()!),r.GetFieldValue<byte[]>(4))||!CryptographicOperations.FixedTimeEquals(TaskRules.Decode(p.GetProperty("auth_key").GetString(),16384),r.GetFieldValue<byte[]>(5))||issued>now+300||issued<now-90*86400L||expires<=now||expires<=issued||expires-issued>90*86400L)throw new ApiFailure(403,"certificate_identity_mismatch");await r.DisposeAsync();
                await using var save=new NpgsqlCommand("UPDATE auth.device SET mls_credential=@cert,mls_expires_at=@expires,mls_admin=@admin WHERE id=@d",c,tx);save.Parameters.AddWithValue("cert",signed);save.Parameters.AddWithValue("expires",DateTimeOffset.FromUnixTimeSeconds(expires).UtcDateTime);save.Parameters.AddWithValue("admin",p.GetProperty("admin").GetBoolean());save.Parameters.AddWithValue("d",device);await save.ExecuteNonQueryAsync(ct);return true;
            }catch(Exception e)when(e is JsonException or InvalidOperationException or FormatException or ArgumentException){throw new ApiFailure(400,"malformed_certificate");}
        },ct);
    }
    public Task<bool> Revoke(Actor a,CryptoRevocationsRequest q,CancellationToken ct)
    {
        Principal(a);var signed=TaskRules.Decode(q.SignedRevocations,131072);return Run(a,(c,tx)=>ApplyRevocations(c,tx,signed,[],ct),ct);
    }
    internal static async Task<bool> ApplyRevocations(NpgsqlConnection c,NpgsqlTransaction tx,byte[] signed,Guid[] required,CancellationToken ct)
    {
            await using var get=new NpgsqlCommand("SELECT public_key,revocation_sequence,revoked_devices FROM auth.organisation FOR UPDATE",c,tx);await using var r=await get.ExecuteReaderAsync(ct);await r.ReadAsync(ct);if(r.IsDBNull(0))throw new ApiFailure(409,"authority_not_initialized");var key=r.GetFieldValue<byte[]>(0);var sequence=r.GetInt64(1);var prior=r.GetFieldValue<Guid[]>(2);await r.DisposeAsync();
            try{
                using var list=Verify(key,signed,"tm-revocation-v1\0","seq","revoked");var p=list.RootElement;var seq=p.GetProperty("seq").GetInt64();var revoked=p.GetProperty("revoked").EnumerateArray().Select(x=>Guid.ParseExact(x.GetString()!,"D")).ToArray();
                if(seq<=sequence||revoked.Length>10000||revoked.Contains(Guid.Empty)||revoked.Distinct().Count()!=revoked.Length||prior.Except(revoked).Any()||required.Except(revoked).Any())throw new ApiFailure(409,"revocation_sequence_or_list_conflict");
                await using var governance=new NpgsqlCommand("SELECT auth.governance_blocks_revocation(@devices,NULL)",c,tx);governance.Parameters.AddWithValue("devices",revoked);if(await governance.ExecuteScalarAsync(ct) is true)throw new ApiFailure(409,"last_principal_governance_required");
                await using var principalScope=new NpgsqlCommand("SELECT auth.principal_governance_targeted(@devices,NULL)",c,tx);principalScope.Parameters.AddWithValue("devices",revoked);if(await principalScope.ExecuteScalarAsync(ct) is true)throw new ApiFailure(409,"principal_governance_required");
                await using var save=new NpgsqlCommand("UPDATE auth.organisation SET revocation_sequence=@seq,signed_revocations=@signed,revoked_devices=@devices; UPDATE auth.device SET revoked_at=coalesce(revoked_at,now()) WHERE id=ANY(@devices); UPDATE auth.session SET revoked_at=coalesce(revoked_at,now()) WHERE device_id=ANY(@devices); UPDATE core.channel SET frozen=true WHERE (task_id,kind) IN(SELECT task_id,channel FROM core.channel_device WHERE device_id=ANY(@devices) AND removed_at IS NULL); UPDATE core.channel_device SET removed_at=now() WHERE device_id=ANY(@devices) AND removed_at IS NULL",c,tx);save.Parameters.AddWithValue("seq",seq);save.Parameters.AddWithValue("signed",signed);save.Parameters.AddWithValue("devices",revoked);await save.ExecuteNonQueryAsync(ct);return true;
            }catch(Exception e)when(e is JsonException or InvalidOperationException or FormatException or ArgumentException){throw new ApiFailure(400,"malformed_revocations");}
    }
    public void Dispose()=>source.Dispose();
}
