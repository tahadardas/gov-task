using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Npgsql;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Auth;

namespace TaskManagement.Api.Features.Realtime;
[Authorize]
public sealed class UpdatesHub(DatabaseSession db,IdentityService identity):Hub
{
    public override async Task OnConnectedAsync()
    {
        if(Context.User is null||!await identity.Validate(Context.User,Context.ConnectionAborted)){Context.Abort();return;}
        var a=Actor.From(Context.User);await Groups.AddToGroupAsync(Context.ConnectionId,$"session:{a.SessionId:N}",Context.ConnectionAborted);await base.OnConnectedAsync();
    }
    public async Task Subscribe(Guid taskId,string channel)
    {
        if(Context.User is null||!await identity.Validate(Context.User,Context.ConnectionAborted))throw new HubException("invalid_session");
        if(channel is not("WORK" or "CHAT" or "FINANCE" or "RESTRICTED"))throw new HubException("invalid_channel");
        var a=Actor.From(Context.User);
        var allowed=await db.Run(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("SELECT count(*) FROM core.channel c JOIN core.task t ON t.id=c.task_id WHERE c.task_id=@id AND c.kind=@ch",c,tx);cmd.Parameters.AddWithValue("id",taskId);cmd.Parameters.AddWithValue("ch",channel);return (long)(await cmd.ExecuteScalarAsync(Context.ConnectionAborted))! ==1;},Context.ConnectionAborted);
        if(!allowed)throw new HubException("channel_not_found");
        var subscriptions=Context.Items.TryGetValue("subscriptions",out var stored)?(HashSet<string>)stored!:new HashSet<string>();
        Context.Items["subscriptions"]=subscriptions;var group=Group(taskId,channel);
        if(subscriptions.Contains(group))return;if(subscriptions.Count>=64)throw new HubException("subscription_limit");
        await Groups.AddToGroupAsync(Context.ConnectionId,group,Context.ConnectionAborted);subscriptions.Add(group);
    }
    public async Task Unsubscribe(Guid taskId,string channel)
    {var group=Group(taskId,channel);await Groups.RemoveFromGroupAsync(Context.ConnectionId,group,Context.ConnectionAborted);if(Context.Items.TryGetValue("subscriptions",out var value))((HashSet<string>)value!).Remove(group);}
    public static string Group(Guid taskId,string channel)=>$"task:{taskId:N}:{channel}";
}
