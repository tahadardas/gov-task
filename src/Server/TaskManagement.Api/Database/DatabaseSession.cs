using System.Security.Claims;
using Npgsql;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Database;

public sealed record Actor(Guid UserId, Guid DeviceId, Guid SessionId, string Role)
{
    public bool Manager => Role is "principal" or "manager";
    public static Actor From(ClaimsPrincipal user)
    {
        if (!Guid.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier), out var u) ||
            !Guid.TryParse(user.FindFirstValue("device_id"), out var d) ||
            !Guid.TryParse(user.FindFirstValue("session_id"), out var s)) throw new ApiFailure(401, "invalid_session");
        return new(u, d, s, user.FindFirstValue(ClaimTypes.Role) ?? "");
    }
}
public sealed class DatabaseSession(NpgsqlDataSource source)
{
    public async Task<T> Run<T>(Actor actor, Func<NpgsqlConnection, NpgsqlTransaction, Task<T>> work, CancellationToken ct)
    {
        await using var connection = await source.OpenConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        await using var bind = new NpgsqlCommand("SELECT auth.bind_session(@u,@d,@s)", connection, transaction);
        bind.Parameters.AddWithValue("u", actor.UserId);
        bind.Parameters.AddWithValue("d", actor.DeviceId);
        bind.Parameters.AddWithValue("s", actor.SessionId);
        await bind.ExecuteScalarAsync(ct);
        var result = await work(connection, transaction);
        await transaction.CommitAsync(ct);
        return result;
    }
    public static async Task Audit(NpgsqlConnection c, NpgsqlTransaction tx, Actor actor, string action, Guid id, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("INSERT INTO core.audit_event(actor_device,action,entity_type,entity_id) VALUES(@d,@a,'task',@id)", c, tx);
        cmd.Parameters.AddWithValue("d", actor.DeviceId); cmd.Parameters.AddWithValue("a", action); cmd.Parameters.AddWithValue("id", id);
        await cmd.ExecuteNonQueryAsync(ct);
    }
}
