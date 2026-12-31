using Microsoft.AspNetCore.SignalR;
using Npgsql;
using TaskManagement.Api.Features.Realtime;

namespace TaskManagement.Api.Features.Scheduling;

/// <summary>A separate pool; never borrows runtime or identity credentials.</summary>
public sealed class SchedulerDatabase(IConfiguration configuration) : IAsyncDisposable
{
    public NpgsqlDataSource Source { get; } = NpgsqlDataSource.Create(
        configuration.GetConnectionString("SchedulerDb") ?? throw new InvalidOperationException("SchedulerDb required."));

    public async Task ValidateRole(CancellationToken ct)
    {
        await using var command = Source.CreateCommand("""
            SELECT NOT r.rolsuper AND NOT r.rolbypassrls AND NOT r.rolcreatedb AND NOT r.rolcreaterole
               AND pg_has_role(current_user,'rt_scheduler','USAGE')
               AND NOT pg_has_role(current_user,'rt_api','USAGE')
               AND NOT pg_has_role(current_user,'rt_identity','USAGE')
               AND NOT pg_has_role(current_user,'rt_backup','USAGE')
               AND NOT pg_has_role(current_user,'rt_audit','USAGE')
               AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                   WHERE n.nspname IN ('auth','core','jobs') AND pg_has_role(current_user,c.relowner,'USAGE'))
               AND NOT EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('auth','core','jobs')
                   AND pg_has_role(current_user,n.nspowner,'USAGE'))
               AND NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                   WHERE n.nspname IN ('auth','core','jobs') AND pg_has_role(current_user,p.proowner,'USAGE'))
            FROM pg_roles r WHERE r.rolname=current_user
            """);
        if (await command.ExecuteScalarAsync(ct) is not true)
            throw new InvalidOperationException("SchedulerDb must use an isolated, non-owner, non-bypass scheduler login.");
    }

    public ValueTask DisposeAsync() => Source.DisposeAsync();
}

public sealed record GenericNotification(long Id, string Message, DateTime CreatedAt);

public sealed class OutboxPublisher(SchedulerDatabase database, IHubContext<UpdatesHub> hub, ILogger<OutboxPublisher> logger)
{
    private sealed record Claimed(long Id, Guid Recipient, DateTime CreatedAt, Guid Token);

    public async Task<int> PublishBatch(CancellationToken ct)
    {
        var items = new List<Claimed>();
        await using (var command = database.Source.CreateCommand("SELECT * FROM jobs.claim_outbox(100,@token)"))
        {
            command.Parameters.AddWithValue("token", Guid.NewGuid());
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
                items.Add(new(reader.GetInt64(0), reader.GetGuid(1), reader.GetDateTime(2), reader.GetGuid(3)));
        } // Claim transaction has committed before any network publication.
        var failures = 0;
        await Parallel.ForEachAsync(items, new ParallelOptions { MaxDegreeOfParallelism = 8, CancellationToken = ct }, async (item, token) =>
        {
            token.ThrowIfCancellationRequested();
            var success = false;
            try
            {
                var groups = new List<string>();
                await using (var sessions = database.Source.CreateCommand("SELECT session_id FROM auth.live_notification_sessions(@user)"))
                {
                    sessions.Parameters.AddWithValue("user", item.Recipient);
                    sessions.CommandTimeout = 10;
                    await using var reader = await sessions.ExecuteReaderAsync(token);
                    while (await reader.ReadAsync(token)) groups.Add($"session:{reader.GetGuid(0):N}");
                }
                // No sessions is fine: the durable cursor API remains the source of truth.
                if (groups.Count > 0)
                {
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                    timeout.CancelAfter(TimeSpan.FromSeconds(5));
                    await hub.Clients.Groups(groups).SendAsync("notification",
                        new GenericNotification(item.Id, "لديك تحديث جديد", item.CreatedAt), timeout.Token);
                }
                success = true;
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
            catch (Exception) { Interlocked.Increment(ref failures); }
            await using var finish = database.Source.CreateCommand("SELECT jobs.finish_outbox(@id,@token,@success)");
            finish.Parameters.AddWithValue("id", item.Id);
            finish.Parameters.AddWithValue("token", item.Token);
            finish.Parameters.AddWithValue("success", success);
            finish.CommandTimeout = 10;
            await finish.ExecuteScalarAsync(token);
        });
        if (failures > 0) logger.LogWarning("Generic notification publication failed; durable retry retained.");
        return items.Count;
    }
}
