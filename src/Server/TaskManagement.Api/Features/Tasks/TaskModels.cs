using Npgsql;
using NpgsqlTypes;

namespace TaskManagement.Api.Features.Tasks;

public enum TaskPhase { Draft, Assigned, Active, Review, Closed, Cancelled }
public enum TaskPriority { Normal = 1, High = 2, Urgent = 3, Critical = 4 }

public sealed record TaskListItem(Guid Id, string PublicReference, TaskPhase Phase, TaskPriority Priority, DateTimeOffset DueAt, long Revision);
public sealed record CreateTaskRequest(string EncryptedPayload, TaskPriority Priority, DateTimeOffset DueAt, string TimeZone = "Asia/Damascus");
public sealed record CreateTaskResponse(Guid Id, string PublicReference, TaskPhase Phase, long Revision);
public sealed record AcknowledgeTaskRequest(long ExpectedRevision);
public sealed record AppendPacketRequest(string Channel, string Kind, long Epoch, long Sequence, string CiphertextBase64, string IdempotencyKey);

public sealed class TaskRepository
{
    private readonly NpgsqlDataSource? dataSource;
    private readonly List<TaskListItem> demoTasks =
    [
        new(Guid.Parse("f7fbb89f-76f7-4e95-bb59-9ef7d23f3d16"), "T-2026-001", TaskPhase.Active, TaskPriority.Urgent, DateTimeOffset.UtcNow.AddHours(5), 1),
        new(Guid.Parse("2ef49680-52e6-4e49-8d15-22fc945c2a7f"), "T-2026-002", TaskPhase.Assigned, TaskPriority.High, DateTimeOffset.UtcNow.AddDays(1), 1)
    ];
    private readonly object gate = new();
    public TaskRepository(IConfiguration configuration)
    {
        var connectionString = configuration.GetConnectionString("TaskDb");
        if (!string.IsNullOrWhiteSpace(connectionString))
        {
            try { dataSource = NpgsqlDataSource.Create(connectionString); } catch { dataSource = null; }
        }
    }
    public async Task<IReadOnlyList<TaskListItem>> ListAsync(CancellationToken cancellationToken)
    {
        if (dataSource is not null)
        {
            try
            {
                await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
                await using var command = new NpgsqlCommand("SELECT id, public_reference, phase::text, priority, due_at, revision FROM core.task ORDER BY due_at, id", connection);
                await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                var result = new List<TaskListItem>();
                while (await reader.ReadAsync(cancellationToken)) result.Add(ReadTask(reader));
                return result;
            }
            catch (NpgsqlException ex) { Console.Error.WriteLine($"Database list unavailable: {ex.SqlState} {ex.Message}"); }
        }
        lock (gate) return demoTasks.OrderBy(x => x.DueAt).ToArray();
    }

    public async Task<TaskListItem> CreateAsync(CreateTaskRequest request, CancellationToken cancellationToken)
    {
        var created = new TaskListItem(Guid.NewGuid(), $"T-{DateTime.UtcNow:yyyyMMdd}-{Random.Shared.Next(100, 999)}", TaskPhase.Draft, request.Priority, request.DueAt, 1);
        if (dataSource is not null)
        {
            try
            {
                var payload = Convert.FromBase64String(request.EncryptedPayload);
                await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
                await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
                await using var command = new NpgsqlCommand("INSERT INTO core.task(id, public_reference, encrypted_payload, phase, priority, due_at, time_zone) VALUES (@id, @reference, @payload, 'draft', @priority, @due, @zone)", connection, transaction);
                command.Parameters.AddWithValue("id", created.Id);
                command.Parameters.AddWithValue("reference", created.PublicReference);
                command.Parameters.AddWithValue("payload", NpgsqlDbType.Bytea, payload);
                command.Parameters.AddWithValue("priority", NpgsqlDbType.Smallint, (short)request.Priority);
                command.Parameters.AddWithValue("due", request.DueAt.UtcDateTime);
                command.Parameters.AddWithValue("zone", request.TimeZone);
                await command.ExecuteNonQueryAsync(cancellationToken);
                await using var audit = new NpgsqlCommand("INSERT INTO core.audit_event(actor_device, action, entity_type, entity_id, context) VALUES (NULL, 'task.created', 'task', @id, '{\"source\":\"api\"}'::jsonb)", connection, transaction);
                audit.Parameters.AddWithValue("id", created.Id);
                await audit.ExecuteNonQueryAsync(cancellationToken);
                await transaction.CommitAsync(cancellationToken);
                return created;
            }
            catch (FormatException) { throw new ArgumentException("encryptedPayload must be base64 ciphertext.", nameof(request)); }
            catch (NpgsqlException ex) { Console.Error.WriteLine($"Database create unavailable: {ex.SqlState} {ex.Message}"); }
        }
        lock (gate) demoTasks.Add(created);
        return created;
    }

    public async Task<TaskListItem?> AcknowledgeAsync(Guid id, long expectedRevision, CancellationToken cancellationToken)
    {
        if (dataSource is not null)
        {
            try
            {
                await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
                await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
                await using var command = new NpgsqlCommand("UPDATE core.task SET phase = 'active', revision = revision + 1, changed_at = now() WHERE id = @id AND revision = @revision RETURNING id, public_reference, phase::text, priority, due_at, revision", connection, transaction);
                command.Parameters.AddWithValue("id", id);
                command.Parameters.AddWithValue("revision", expectedRevision);
                await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                if (!await reader.ReadAsync(cancellationToken)) { await transaction.RollbackAsync(cancellationToken); return null; }
                var result = ReadTask(reader);
                await reader.DisposeAsync();
                await using var audit = new NpgsqlCommand("INSERT INTO core.audit_event(actor_device, action, entity_type, entity_id, context) VALUES (NULL, 'task.acknowledged', 'task', @id, '{\"source\":\"api\"}'::jsonb)", connection, transaction);
                audit.Parameters.AddWithValue("id", id);
                await audit.ExecuteNonQueryAsync(cancellationToken);
                await transaction.CommitAsync(cancellationToken);
                return result;
            }
            catch (NpgsqlException ex) { Console.Error.WriteLine($"Database acknowledge unavailable: {ex.SqlState} {ex.Message}"); }
        }
        lock (gate)
        {
            var index = demoTasks.FindIndex(x => x.Id == id);
            if (index < 0 || demoTasks[index].Revision != expectedRevision) return null;
            var current = demoTasks[index];
            demoTasks[index] = current with { Phase = TaskPhase.Active, Revision = current.Revision + 1 };
            return demoTasks[index];
        }
    }

    private static TaskListItem ReadTask(NpgsqlDataReader reader)
    {
        var phase = Enum.Parse<TaskPhase>(reader.GetString(2), ignoreCase: true);
        var due = reader.GetFieldValue<DateTime>(4);
        return new TaskListItem(reader.GetGuid(0), reader.GetString(1), phase, (TaskPriority)reader.GetInt16(3), new DateTimeOffset(DateTime.SpecifyKind(due, DateTimeKind.Utc)), reader.GetInt64(5));
    }
}
