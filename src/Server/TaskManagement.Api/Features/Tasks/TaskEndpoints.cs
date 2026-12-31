using TaskManagement.Api.Database;
using Microsoft.AspNetCore.SignalR;
using TaskManagement.Api.Features.Realtime;

namespace TaskManagement.Api.Features.Tasks;
public static class TaskEndpoints
{
    public static IEndpointRouteBuilder MapTaskEndpoints(this IEndpointRouteBuilder routes)
    {
        var group=routes.MapGroup("/api/v1/tasks").WithTags("Tasks").RequireAuthorization();
        group.MapGet("", async(HttpContext h,TaskRepository r,int? limit,DateTimeOffset? afterDueAt,Guid? afterId,TaskPhase? phase,CancellationToken ct)=>
        {
            if(limit is <1 or >100 || afterDueAt.HasValue!=afterId.HasValue || phase.HasValue&&!Enum.IsDefined(phase.Value))throw new ApiFailure(400,"invalid_filter");
            return Results.Ok(await r.ListAsync(Actor.From(h.User),limit??50,afterDueAt,afterId,phase,ct));
        });
        group.MapGet("/{id:guid}",async(Guid id,HttpContext h,TaskRepository r,CancellationToken ct)=>Results.Ok(await r.GetAsync(Actor.From(h.User),id,ct)));
        group.MapPut("/{id:guid}",async(Guid id,UpdateTaskRequest q,HttpContext h,TaskRepository r,CancellationToken ct)=>Results.Ok(await r.UpdateAsync(Actor.From(h.User),id,q,ct))).RequireAuthorization("manager");
        group.MapGet("/{id:guid}/members",async(Guid id,HttpContext h,TaskRepository r,CancellationToken ct)=>Results.Ok(await r.MembersAsync(Actor.From(h.User),id,ct)));
        group.MapGet("/{id:guid}/history",async(Guid id,long? afterRevision,HttpContext h,TaskRepository r,CancellationToken ct)=>Results.Ok(await r.HistoryAsync(Actor.From(h.User),id,afterRevision??0,ct)));
        group.MapPost("",async(CreateTaskRequest q,HttpContext h,TaskRepository r,CancellationToken ct)=>
        {var task=await r.CreateAsync(Actor.From(h.User),q,ct);return Results.Created($"/api/v1/tasks/{task.Id}",new CreateTaskResponse(task.Id,task.PublicReference,task.Phase,task.Revision));}).RequireAuthorization("manager");
        group.MapPost("/{id:guid}/assign",async(Guid id,AssignTaskRequest q,HttpContext h,TaskRepository r,CancellationToken ct)=>Results.Ok(await r.AssignAsync(Actor.From(h.User),id,q,ct))).RequireAuthorization("manager");
        group.MapPost("/{id:guid}/acknowledge",async(Guid id,AcknowledgeTaskRequest q,HttpContext h,TaskRepository r,CancellationToken ct)=>Results.Ok(await r.AcknowledgeAsync(Actor.From(h.User),id,q.ExpectedRevision,ct)));
        group.MapPost("/{id:guid}/transition",async(Guid id,TransitionRequest q,HttpContext h,TaskRepository r,CancellationToken ct)=>Results.Ok(await r.TransitionAsync(Actor.From(h.User),id,q,ct)));
        group.MapPost("/{id:guid}/packets",async(Guid id,AppendPacketRequest q,HttpContext h,TaskRepository r,IHubContext<UpdatesHub> updates,CancellationToken ct)=>
        {var stored=await r.AppendAsync(Actor.From(h.User),id,q,ct);await updates.Clients.Group(UpdatesHub.Group(id,q.Channel)).SendAsync("Updated",new{message="لديك تحديث جديد"},ct);return Results.Ok(stored);});
        group.MapGet("/{id:guid}/packets",async(Guid id,string channel,long? after,int? limit,HttpContext h,TaskRepository r,CancellationToken ct)=>
        {if(channel is not("WORK" or "CHAT" or "FINANCE" or "RESTRICTED")||after is <0||limit is <1 or >100)throw new ApiFailure(400,"invalid_cursor");return Results.Ok(await r.PacketsAsync(Actor.From(h.User),id,channel,after??0,limit??50,ct));});
        routes.MapGet("/api/v1/dashboard",async(HttpContext h,TaskRepository r,CancellationToken ct)=>Results.Ok(await r.DashboardAsync(Actor.From(h.User),ct))).RequireAuthorization();
        return routes;
    }
}
