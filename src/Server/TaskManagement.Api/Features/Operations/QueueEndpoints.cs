using Npgsql;
using NpgsqlTypes;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Operations;

/// <summary>
/// Cross-task work queues. They return public metadata only (references, severities, states,
/// timestamps). Sealed descriptions, amounts and message bodies never leave their channels here;
/// forced RLS limits every row to tasks and channels the calling device is a member of.
/// </summary>
public static class QueueEndpoints
{
    public static IEndpointRouteBuilder MapQueueEndpoints(this IEndpointRouteBuilder routes)
    {
        var g = routes.MapGroup("/api/v1/queues").RequireAuthorization();
        g.MapGet("/obstacles", (bool? resolved, int? limit, HttpContext h, QueueRepository r, CancellationToken ct) =>
        {
            if (limit is < 1 or > 100) throw new ApiFailure(400, "invalid_filter");
            return r.Obstacles(Actor.From(h.User), resolved == true, limit ?? 50, ct);
        });
        g.MapGet("/expenses", (string? state, int? limit, HttpContext h, QueueRepository r, CancellationToken ct) =>
        {
            if (limit is < 1 or > 100 || state is not (null or "draft" or "submitted" or "approved" or "rejected" or "paid" or "cancelled")) throw new ApiFailure(400, "invalid_filter");
            return r.Expenses(Actor.From(h.User), state, limit ?? 50, ct);
        });
        g.MapGet("/reminders", (DateTimeOffset? from, DateTimeOffset? to, int? limit, HttpContext h, QueueRepository r, CancellationToken ct) =>
        {
            var start = from ?? DateTimeOffset.UtcNow; var end = to ?? start.AddDays(14);
            if (limit is < 1 or > 100 || end <= start || (end - start).TotalDays > 62) throw new ApiFailure(400, "invalid_filter");
            return r.Reminders(Actor.From(h.User), start, end, limit ?? 50, ct);
        });
        g.MapGet("/channels", (int? limit, HttpContext h, QueueRepository r, CancellationToken ct) =>
        {
            if (limit is < 1 or > 100) throw new ApiFailure(400, "invalid_filter");
            return r.Channels(Actor.From(h.User), limit ?? 100, ct);
        });
        return routes;
    }
}

public sealed class QueueRepository(DatabaseSession db)
{
    public Task<object> Obstacles(Actor a, bool includeResolved, int limit, CancellationToken ct) => db.Run<object>(a, async (c, tx) =>
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT o.id,o.task_id,t.public_reference,o.severity,o.follow_up_at,o.responsible_id,o.created_by,o.created_at,o.resolved_at,o.revision
            FROM core.obstacle o JOIN core.task t ON t.id=o.task_id
            WHERE (@all OR o.resolved_at IS NULL)
            ORDER BY (o.resolved_at IS NULL) DESC,o.severity DESC,o.created_at,o.id LIMIT @limit
            """, c, tx);
        cmd.Parameters.AddWithValue("all", includeResolved); cmd.Parameters.AddWithValue("limit", limit);
        await using var rd = await cmd.ExecuteReaderAsync(ct); var items = new List<object>();
        while (await rd.ReadAsync(ct)) items.Add(new
        {
            id = rd.GetGuid(0), taskId = rd.GetGuid(1), publicReference = rd.GetString(2), severity = rd.GetInt16(3),
            followUpAt = rd.IsDBNull(4) ? (DateTime?)null : rd.GetDateTime(4), responsibleId = rd.IsDBNull(5) ? (Guid?)null : rd.GetGuid(5),
            createdBy = rd.GetGuid(6), createdAt = rd.GetDateTime(7), resolvedAt = rd.IsDBNull(8) ? (DateTime?)null : rd.GetDateTime(8), revision = rd.GetInt64(9)
        });
        return new { items };
    }, ct);

    public Task<object> Expenses(Actor a, string? state, int limit, CancellationToken ct) => db.Run<object>(a, async (c, tx) =>
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT e.id,e.task_id,t.public_reference,e.state,e.submitted_by,e.created_at,e.revision
            FROM core.expense e JOIN core.task t ON t.id=e.task_id
            WHERE (@state IS NULL OR e.state=@state)
            ORDER BY e.created_at DESC,e.id LIMIT @limit
            """, c, tx);
        cmd.Parameters.AddWithValue("state", NpgsqlDbType.Text, state ?? (object)DBNull.Value); cmd.Parameters.AddWithValue("limit", limit);
        await using var rd = await cmd.ExecuteReaderAsync(ct); var items = new List<object>();
        while (await rd.ReadAsync(ct)) items.Add(new { id = rd.GetGuid(0), taskId = rd.GetGuid(1), publicReference = rd.GetString(2), state = rd.GetString(3), submittedBy = rd.GetGuid(4), createdAt = rd.GetDateTime(5), revision = rd.GetInt64(6), own = rd.GetGuid(4) == a.UserId });
        return new { items };
    }, ct);

    public Task<object> Reminders(Actor a, DateTimeOffset from, DateTimeOffset to, int limit, CancellationToken ct) => db.Run<object>(a, async (c, tx) =>
    {
        // Next occurrence = first run + processed occurrences × interval; finished or cancelled schedules are excluded.
        await using var cmd = new NpgsqlCommand("""
            SELECT r.id,r.task_id,t.public_reference,r.kind,n.next_at,r.recipient_id,(r.repeat_count>1)
            FROM jobs.reminder r JOIN core.task t ON t.id=r.task_id
            CROSS JOIN LATERAL (SELECT r.run_at+make_interval(secs=>COALESCE(r.repeat_every_seconds,0)::double precision*r.occurrences_processed) AS next_at) n
            WHERE r.cancelled_at IS NULL AND r.completed_at IS NULL AND r.occurrences_processed<r.repeat_count AND n.next_at>=@from AND n.next_at<@to
            ORDER BY n.next_at,r.id LIMIT @limit
            """, c, tx);
        cmd.Parameters.AddWithValue("from", from.UtcDateTime); cmd.Parameters.AddWithValue("to", to.UtcDateTime); cmd.Parameters.AddWithValue("limit", limit);
        await using var rd = await cmd.ExecuteReaderAsync(ct); var items = new List<object>();
        while (await rd.ReadAsync(ct)) items.Add(new { id = rd.GetGuid(0), taskId = rd.GetGuid(1), publicReference = rd.GetString(2), kind = rd.GetString(3), nextAt = rd.GetDateTime(4), recipientId = rd.GetGuid(5), recurring = rd.GetBoolean(6), mine = rd.GetGuid(5) == a.UserId });
        return new { items };
    }, ct);

    public Task<object> Channels(Actor a, int limit, CancellationToken ct) => db.Run<object>(a, async (c, tx) =>
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT ch.task_id,t.public_reference,ch.kind,t.phase::text,COALESCE(p.sequence_no,0),p.created_at,t.owner_id
            FROM core.channel ch JOIN core.task t ON t.id=ch.task_id
            LEFT JOIN LATERAL (SELECT sequence_no,created_at FROM core.packet x WHERE x.task_id=ch.task_id AND x.channel=ch.kind ORDER BY sequence_no DESC LIMIT 1) p ON true
            WHERE ch.kind IN ('CHAT','FINANCE')
            ORDER BY p.created_at DESC NULLS LAST,ch.task_id,ch.kind LIMIT @limit
            """, c, tx);
        cmd.Parameters.AddWithValue("limit", limit);
        await using var rd = await cmd.ExecuteReaderAsync(ct); var items = new List<object>();
        while (await rd.ReadAsync(ct)) items.Add(new { taskId = rd.GetGuid(0), publicReference = rd.GetString(1), channel = rd.GetString(2), phase = rd.GetString(3), lastSequence = rd.GetInt64(4), lastAt = rd.IsDBNull(5) ? (DateTime?)null : rd.GetDateTime(5), ownerId = rd.IsDBNull(6) ? (Guid?)null : rd.GetGuid(6) });
        return new { items };
    }, ct);
}
