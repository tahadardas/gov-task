using System.Security.Cryptography;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Auth;
public sealed record RefreshRequest(string Client,Guid DeviceId,Guid ChallengeId,string DeviceSignature,string? RefreshToken = null);
public sealed partial class IdentityService
{
    private async Task<LoginSession> StartRefresh(NpgsqlConnection c,NpgsqlTransaction tx,LoginSession login,string client,CancellationToken ct)
    {
        var family=Guid.CreateVersion7();var expires=DateTimeOffset.UtcNow.AddHours(refreshHours);
        await using var cmd=new NpgsqlCommand("INSERT INTO auth.refresh_family(id,user_id,device_id,client,expires_at) VALUES(@id,@u,@d,@client,@expires)",c,tx);cmd.Parameters.AddWithValue("id",family);cmd.Parameters.AddWithValue("u",login.UserId);cmd.Parameters.AddWithValue("d",login.DeviceId);cmd.Parameters.AddWithValue("client",client);cmd.Parameters.AddWithValue("expires",expires.UtcDateTime);await cmd.ExecuteNonQueryAsync(ct);
        return await Rotate(c,tx,login,client,family,expires,ct);
    }
    private static async Task<LoginSession> Rotate(NpgsqlConnection c,NpgsqlTransaction tx,LoginSession login,string client,Guid family,DateTimeOffset expires,CancellationToken ct)
    {
        var bytes=RandomNumberGenerator.GetBytes(32);var token=Base64UrlEncoder.Encode(bytes);
        await using var cmd=new NpgsqlCommand("INSERT INTO auth.refresh_token(hash,family_id,expires_at) VALUES(@hash,@family,@refreshExpires); INSERT INTO auth.session(id,user_id,device_id,expires_at,client,refresh_family_id) VALUES(@s,@u,@d,@expires,@client,@family)",c,tx);cmd.Parameters.AddWithValue("hash",SHA256.HashData(bytes));cmd.Parameters.AddWithValue("family",family);cmd.Parameters.AddWithValue("refreshExpires",expires.UtcDateTime);cmd.Parameters.AddWithValue("s",login.SessionId);cmd.Parameters.AddWithValue("u",login.UserId);cmd.Parameters.AddWithValue("d",login.DeviceId);cmd.Parameters.AddWithValue("expires",login.ExpiresAt.UtcDateTime);cmd.Parameters.AddWithValue("client",client);await cmd.ExecuteNonQueryAsync(ct);return login with{RefreshToken=token,RefreshExpiresAt=expires};
    }
    public async Task<LoginSession> Refresh(RefreshRequest q,string token,CancellationToken ct)
    {
        if(token.Length!=43||token.Any(x=>!char.IsAsciiLetterOrDigit(x)&&x is not('_' or '-')))throw new ApiFailure(401,"invalid_refresh");
        byte[] bytes;try{bytes=Base64UrlEncoder.DecodeBytes(token);}catch(Exception e)when(e is FormatException or ArgumentException){throw new ApiFailure(401,"invalid_refresh");}
        if(bytes.Length!=32||Base64UrlEncoder.Encode(bytes)!=token||q.DeviceId==Guid.Empty||q.DeviceSignature.Length>256)throw new ApiFailure(401,"invalid_refresh");var hash=SHA256.HashData(bytes);
        await using var c=await source.OpenConnectionAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);
        await using var lookup=new NpgsqlCommand("SELECT f.id,f.user_id FROM auth.refresh_token t JOIN auth.refresh_family f ON f.id=t.family_id WHERE t.hash=@hash AND f.device_id=@d AND f.client=@client",c,tx);lookup.Parameters.AddWithValue("hash",hash);lookup.Parameters.AddWithValue("d",q.DeviceId);lookup.Parameters.AddWithValue("client",q.Client);await using var r=await lookup.ExecuteReaderAsync(ct);if(!await r.ReadAsync(ct))throw new ApiFailure(401,"invalid_refresh");var family=r.GetGuid(0);var user=r.GetGuid(1);await r.DisposeAsync();
        // Lock order matches identity disable/revoke paths. Never trust role or keys from the body.
        await using var getUser=new NpgsqlCommand("SELECT role FROM auth.app_user WHERE id=@u AND enabled FOR UPDATE",c,tx);getUser.Parameters.AddWithValue("u",user);var role=await getUser.ExecuteScalarAsync(ct) as string??throw new ApiFailure(401,"invalid_refresh");
        await using var getDevice=new NpgsqlCommand("SELECT credential FROM auth.device WHERE id=@d AND user_id=@u AND approved_at IS NOT NULL AND revoked_at IS NULL FOR UPDATE",c,tx);getDevice.Parameters.AddWithValue("d",q.DeviceId);getDevice.Parameters.AddWithValue("u",user);var key=await getDevice.ExecuteScalarAsync(ct) as byte[]??throw new ApiFailure(401,"invalid_refresh");
        await using var challenge=new NpgsqlCommand("UPDATE auth.device_challenge SET consumed_at=now() WHERE id=@id AND device_id=@d AND expires_at>now() AND consumed_at IS NULL RETURNING challenge",c,tx);challenge.Parameters.AddWithValue("id",q.ChallengeId);challenge.Parameters.AddWithValue("d",q.DeviceId);var nonce=await challenge.ExecuteScalarAsync(ct) as byte[];
        if(nonce is null||!VerifyDevice(key,nonce,q.DeviceSignature)){await tx.CommitAsync(ct);throw new ApiFailure(401,"invalid_device_proof");}
        await using var getFamily=new NpgsqlCommand("SELECT expires_at,revoked_at FROM auth.refresh_family WHERE id=@f FOR UPDATE",c,tx);getFamily.Parameters.AddWithValue("f",family);await using var fr=await getFamily.ExecuteReaderAsync(ct);await fr.ReadAsync(ct);var expires=new DateTimeOffset(DateTime.SpecifyKind(fr.GetDateTime(0),DateTimeKind.Utc));var revoked=!fr.IsDBNull(1);await fr.DisposeAsync();
        await using var consume=new NpgsqlCommand("UPDATE auth.refresh_token SET consumed_at=now() WHERE hash=@hash AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now() RETURNING hash",c,tx);consume.Parameters.AddWithValue("hash",hash);var fresh=await consume.ExecuteScalarAsync(ct) is byte[];
        if(!fresh||revoked||expires<=DateTimeOffset.UtcNow){await using var revoke=new NpgsqlCommand("UPDATE auth.refresh_family SET revoked_at=coalesce(revoked_at,now()) WHERE id=@f",c,tx);revoke.Parameters.AddWithValue("f",family);await revoke.ExecuteNonQueryAsync(ct);await tx.CommitAsync(ct);throw new ApiFailure(401,"refresh_reuse_or_expiry");}
        var login=new LoginSession(user,q.DeviceId,Guid.CreateVersion7(),role,DateTimeOffset.UtcNow.AddMinutes(15));login=await Rotate(c,tx,login,q.Client,family,expires,ct);await tx.CommitAsync(ct);return login;
    }
}
