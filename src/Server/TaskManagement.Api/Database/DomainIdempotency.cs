using System.Security.Cryptography;
using Npgsql;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Database;
internal static class DomainIdempotency
{
    public static async Task<bool> Replay(NpgsqlConnection c,NpgsqlTransaction tx,Actor a,Guid key,Guid entity,string operation,byte[] hash,CancellationToken ct)
    {
        if(key==Guid.Empty)throw new ApiFailure(400,"invalid_idempotency_key");
        await using(var l=new NpgsqlCommand("SELECT pg_advisory_xact_lock(hashtextextended(@key,0))",c,tx)){l.Parameters.AddWithValue("key",$"{a.UserId}:{key}");await l.ExecuteScalarAsync(ct);}
        await using(var old=new NpgsqlCommand("SELECT operation,request_hash,entity_id FROM core.idempotency WHERE actor_id=@u AND key=@key",c,tx)){old.Parameters.AddWithValue("u",a.UserId);old.Parameters.AddWithValue("key",key);await using var r=await old.ExecuteReaderAsync(ct);if(await r.ReadAsync(ct)){if(r.GetString(0)!=operation||r.GetGuid(2)!=entity||!CryptographicOperations.FixedTimeEquals(r.GetFieldValue<byte[]>(1),hash))throw new ApiFailure(409,"idempotency_conflict");return true;}}
        await using var save=new NpgsqlCommand("INSERT INTO core.idempotency(actor_id,key,operation,request_hash,entity_id) VALUES(@u,@key,@op,@hash,@entity)",c,tx);save.Parameters.AddWithValue("u",a.UserId);save.Parameters.AddWithValue("key",key);save.Parameters.AddWithValue("op",operation);save.Parameters.AddWithValue("hash",hash);save.Parameters.AddWithValue("entity",entity);await save.ExecuteNonQueryAsync(ct);return false;
    }
}
