using System.Security.Cryptography;
using System.Text.Json;
using Npgsql;
using NpgsqlTypes;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Operations;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Scheduling;

public sealed record PersistentReminderRequest(Guid Id, DateTimeOffset RunAt, string Kind,
    Guid? RecipientId = null, int? RepeatEverySeconds = null, int RepeatCount = 1);

public static class SchedulingEndpoints
{
    public static IServiceCollection AddGovTaskScheduling(this IServiceCollection services, IConfiguration configuration)
    {
        if (string.IsNullOrWhiteSpace(configuration.GetConnectionString("SchedulerDb")))
            throw new InvalidOperationException("SchedulerDb is required for persistent scheduling.");
        services.AddScoped<ReminderRepository>();
        services.AddSingleton<SchedulerDatabase>();
        services.AddSingleton<OutboxPublisher>();
        services.AddHostedService<ReminderWorker>();
        return services;
    }

    public static IEndpointRouteBuilder MapGovTaskScheduling(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/v1/tasks/{taskId:guid}/reminders").RequireAuthorization();
        group.MapGet("", async (Guid taskId, HttpContext h, ReminderRepository r, CancellationToken ct) =>
            Results.Ok(await r.List(Actor.From(h.User), taskId, ct)));
        group.MapPost("", async (Guid taskId, PersistentReminderRequest q, HttpContext h, ReminderRepository r, CancellationToken ct) =>
            Results.Ok(await r.Create(Actor.From(h.User), taskId, q, ct)));
        group.MapDelete("/{id:guid}", async (Guid taskId, Guid id, HttpContext h, ReminderRepository r, CancellationToken ct) =>
        {
            await r.Cancel(Actor.From(h.User), taskId, id, ct);
            return Results.NoContent();
        });
        return routes;
    }
}

public sealed class ReminderRepository(DatabaseSession db, TaskRepository tasks)
{
    public async Task<object> Create(Actor actor, Guid taskId, PersistentReminderRequest request, CancellationToken ct)
    {
        await tasks.GetAsync(actor, taskId, ct);
        if (request.Id == Guid.Empty || request.RecipientId == Guid.Empty ||
            request.Kind is not ("scheduled" or "due" or "unacknowledged" or "obstacle" or "review" or "expense" or "escalation") ||
            request.RepeatEverySeconds is < 60 or > 2592000 || request.RepeatCount is < 1 or > 1000 ||
            (request.RepeatCount > 1 && request.RepeatEverySeconds is null))
            throw new ApiFailure(400, "invalid_reminder");
        var recipient = request.RecipientId ?? actor.UserId;
        // Canonical UTC and effective defaults make semantically identical retries identical.
        var hash = SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
        {
            taskId, request.Id, recipient, request.Kind, runAt = request.RunAt.UtcDateTime,
            request.RepeatEverySeconds, request.RepeatCount
        }));
        return await db.Run<object>(actor, async (c, tx) =>
        {
            await using var command = new NpgsqlCommand(
                "SELECT jobs.create_reminder(@task,@id,@recipient,@kind,@run,@interval,@count,@hash)", c, tx);
            command.Parameters.AddWithValue("task", taskId);
            command.Parameters.AddWithValue("id", request.Id);
            command.Parameters.AddWithValue("recipient", recipient);
            command.Parameters.AddWithValue("kind", request.Kind);
            command.Parameters.AddWithValue("run", request.RunAt.UtcDateTime);
            command.Parameters.AddWithValue("interval", NpgsqlDbType.Integer, request.RepeatEverySeconds ?? (object)DBNull.Value);
            command.Parameters.AddWithValue("count", request.RepeatCount);
            command.Parameters.AddWithValue("hash", hash);
            try { await command.ExecuteScalarAsync(ct); }
            catch (PostgresException ex) when (ex.SqlState is "22023" or "42501" or "23505" or "54000")
            {
                throw new ApiFailure(ex.SqlState switch { "42501" => 403, "23505" or "54000" => 409, _ => 400 },
                    ex.SqlState switch { "42501" => "reminder_forbidden", "23505" => "idempotency_conflict", "54000" => "reminder_limit", _ => "invalid_reminder" });
            }
            return new { id = request.Id };
        }, ct);
    }

    public async Task<object> List(Actor actor, Guid taskId, CancellationToken ct)
    {
        await tasks.GetAsync(actor, taskId, ct);
        return await db.Run<object>(actor, async (c, tx) =>
        {
            await using var command = new NpgsqlCommand("""
                SELECT id,kind,run_at,completed_at,cancelled_at,recipient_id,repeat_every_seconds,
                       repeat_count,occurrences_processed,last_outcome
                FROM jobs.reminder WHERE task_id=@task
                ORDER BY (completed_at IS NOT NULL OR cancelled_at IS NOT NULL),run_at,id LIMIT 100
                """, c, tx);
            command.Parameters.AddWithValue("task", taskId);
            await using var reader = await command.ExecuteReaderAsync(ct);
            var items = new List<object>();
            while (await reader.ReadAsync(ct))
                items.Add(new
                {
                    id = reader.GetGuid(0), kind = reader.GetString(1), runAt = reader.GetDateTime(2),
                    completed = !reader.IsDBNull(3), cancelled = !reader.IsDBNull(4), recipientId = reader.GetGuid(5),
                    repeatEverySeconds = reader.IsDBNull(6) ? (int?)null : reader.GetInt32(6),
                    repeatCount = reader.GetInt32(7), occurrencesProcessed = reader.GetInt32(8),
                    lastOutcome = reader.IsDBNull(9) ? null : reader.GetString(9)
                });
            return new { items };
        }, ct);
    }

    public async Task Cancel(Actor actor, Guid taskId, Guid id, CancellationToken ct)
    {
        await tasks.GetAsync(actor, taskId, ct);
        await db.Run(actor, async (c, tx) =>
        {
            await using var command = new NpgsqlCommand("SELECT jobs.cancel_reminder(@task,@id)", c, tx);
            command.Parameters.AddWithValue("task", taskId);
            command.Parameters.AddWithValue("id", id);
            if (await command.ExecuteScalarAsync(ct) is not true) throw new ApiFailure(404, "reminder_not_found");
            await DatabaseSession.Audit(c, tx, actor, "reminder.cancelled", taskId, ct);
            return true;
        }, ct);
    }
}
