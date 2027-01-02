namespace TaskManagement.Api.Features.Tasks;

public enum TaskPhase { Draft, Assigned, Active, Review, Closed, Cancelled }
public enum TaskPriority { Normal = 1, High = 2, Urgent = 3, Critical = 4 }
public sealed record TaskListQuery(int Limit, DateTimeOffset? AfterDueAt, Guid? AfterId, TaskPhase? Phase, TaskPriority? Priority = null, string? Search = null, string? View = null, DateTimeOffset? From = null, DateTimeOffset? To = null, bool Descending = false)
{
    public static readonly string[] Views = ["active", "dueToday", "overdue", "awaitingReceipt", "awaitingReview", "open"];
}
public sealed record TaskListItem(Guid Id, string PublicReference, TaskPhase Phase, TaskPriority Priority, DateTimeOffset DueAt, long Revision, Guid? OwnerId = null)
{
    // List-only metadata; members are limited by RLS to what the caller may see (owners see all, members see themselves).
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] public DateTimeOffset? UpdatedAt { get; init; }
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] public Guid? LeadId { get; init; }
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] public Guid[]? Members { get; init; }
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] public int? MemberCount { get; init; }
}
public sealed record CreateTaskRequest(string EncryptedPayload, TaskPriority Priority, DateTimeOffset DueAt, Guid IdempotencyKey, string TimeZone = "Asia/Damascus", [property: System.Text.Json.Serialization.JsonPropertyName("id")] Guid? ClientGeneratedId = null);
public sealed record CreateTaskResponse(Guid Id, string PublicReference, TaskPhase Phase, long Revision);
public sealed record AcknowledgeTaskRequest(long ExpectedRevision);
public sealed record AppendPacketRequest(string Channel, string Kind, long Epoch, long Sequence, string CiphertextBase64, string IdempotencyKey);
public sealed record TransitionRequest(TaskPhase Phase, long ExpectedRevision, string? EncryptedReason = null,long? Epoch = null,Guid? IdempotencyKey = null);
public sealed record AssignTaskRequest(Guid[] Members, long ExpectedRevision, Guid? LeadUserId = null);
public sealed record OwnerTransferRequest(Guid NewOwnerId,long ExpectedRevision);
public sealed record UpdateTaskRequest(TaskPriority Priority,DateTimeOffset DueAt,long ExpectedRevision,string? EncryptedPayload = null);
public sealed record TaskCursor(DateTimeOffset DueAt, Guid Id);
public sealed record TaskPage(IReadOnlyList<TaskListItem> Items, TaskCursor? NextCursor);

public static class TaskRules
{
    public const int MaxPayloadBytes = 1024 * 1024;
    public const int MaxAttachmentBytes = 25 * 1024 * 1024;
    public static bool CanTransition(TaskPhase from, TaskPhase to, bool owner) => (from, to) switch
    {
        (TaskPhase.Draft, TaskPhase.Cancelled) => owner,
        (TaskPhase.Assigned, TaskPhase.Active) => true,
        (TaskPhase.Active, TaskPhase.Review) => true,
        (TaskPhase.Review, TaskPhase.Active) => owner,
        (TaskPhase.Review, TaskPhase.Closed) => owner,
        (TaskPhase.Closed, TaskPhase.Active) => owner,
        (TaskPhase.Assigned or TaskPhase.Active or TaskPhase.Review, TaskPhase.Cancelled) => owner,
        _ => false
    };
    public static byte[] Decode(string? value, int max = MaxPayloadBytes)
    {
        if (string.IsNullOrWhiteSpace(value))
            throw new ApiFailure(400, "invalid_ciphertext");
        if (value.Length > ((max + 2) / 3) * 4) throw new ApiFailure(413,"payload_too_large");
        byte[] result;
        try { result = Convert.FromBase64String(value); }
        catch (FormatException) { throw new ApiFailure(400, "invalid_ciphertext"); }
        if (result.Length == 0 || result.Length > max) throw new ApiFailure(413, "payload_too_large");
        return result;
    }
}
public sealed class ApiFailure(int status, string code) : Exception(code)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
}
