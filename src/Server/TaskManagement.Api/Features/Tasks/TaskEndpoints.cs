using Microsoft.AspNetCore.Http.HttpResults;

namespace TaskManagement.Api.Features.Tasks;

public static class TaskEndpoints
{
    public static IEndpointRouteBuilder MapTaskEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/v1/tasks").WithTags("Tasks");
        group.MapGet("", async (TaskRepository repository, CancellationToken cancellationToken) => Results.Ok(await repository.ListAsync(cancellationToken)));
        group.MapPost("", async (CreateTaskRequest request, TaskRepository repository, CancellationToken cancellationToken) =>
        {
            if (string.IsNullOrWhiteSpace(request.EncryptedPayload) || request.EncryptedPayload.Length > 90_000_000)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["encryptedPayload"] = ["يجب إرسال حزمة مشفرة صالحة ضمن الحجم المسموح."] });
            var task = await repository.CreateAsync(request, cancellationToken);
            return Results.Created($"/api/v1/tasks/{task.Id}", new CreateTaskResponse(task.Id, task.PublicReference, task.Phase, task.Revision));
        }).RequireAuthorization();
        group.MapPost("/{id:guid}/acknowledge", async (Guid id, AcknowledgeTaskRequest request, TaskRepository repository, CancellationToken cancellationToken) =>
        {
            var task = await repository.AcknowledgeAsync(id, request.ExpectedRevision, cancellationToken);
            return task is null ? Results.Conflict(new { code = "revision_conflict", message = "تغيرت المهمة. حدّث بياناتك ثم أعد المحاولة." }) : Results.Ok(task);
        }).RequireAuthorization();
        group.MapPost("/{id:guid}/packets", (Guid id, AppendPacketRequest request) =>
        {
            if (!Guid.TryParse(request.IdempotencyKey, out _)) return Results.BadRequest(new { message = "مفتاح العملية غير صالح." });
            if (request.Channel is not ("WORK" or "CHAT" or "FINANCE" or "RESTRICTED")) return Results.BadRequest(new { message = "القناة غير معروفة." });
            return Results.Accepted($"/api/v1/tasks/{id}/packets", new { accepted = true, content = "ciphertext", request.Sequence });
        }).RequireAuthorization();
        return routes;
    }
}
