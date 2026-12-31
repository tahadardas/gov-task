using Npgsql;

namespace TaskManagement.Api.Features.Tasks;
internal static class WorkActions
{
    public static void RequireProof(long? epoch,Guid? key)
    {
        if(epoch is null or <0||key is null||key==Guid.Empty)throw new ApiFailure(400,"WORK_epoch_and_idempotency_required");
    }
    public static async Task<Guid> Packet(NpgsqlConnection c,NpgsqlTransaction tx,Guid task,Guid key,long epoch,byte[] bytes,CancellationToken ct)
    {
        await using var cmd=new NpgsqlCommand("SELECT core.work_packet(@task,@key,@epoch,@bytes)",c,tx);cmd.Parameters.AddWithValue("task",task);cmd.Parameters.AddWithValue("key",key);cmd.Parameters.AddWithValue("epoch",epoch);cmd.Parameters.AddWithValue("bytes",bytes);return (Guid)(await cmd.ExecuteScalarAsync(ct))!;
    }
}
