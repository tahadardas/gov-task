using Npgsql;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Reports;
public static class ReportPeriods
{
    public static (DateTimeOffset Start,DateTimeOffset End) Bounds(string period,DateTimeOffset instant)
    {
        var zone=TimeZoneInfo.FindSystemTimeZoneById("Asia/Damascus");var local=TimeZoneInfo.ConvertTime(instant,zone).Date;
        DateTime start,end;
        switch(period){case "daily":start=local;end=start.AddDays(1);break;case "weekly":start=local.AddDays(-((int)local.DayOfWeek+6)%7);end=start.AddDays(7);break;case "monthly":start=new DateTime(local.Year,local.Month,1);end=start.AddMonths(1);break;default:throw new ApiFailure(400,"invalid_period");}
        return (new(TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(start,DateTimeKind.Unspecified),zone)),new(TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(end,DateTimeKind.Unspecified),zone)));
    }
}
public static class ReportEndpoints
{
    public static IEndpointRouteBuilder MapReportEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapGet("/api/v1/reports",async(string period,DateTimeOffset? at,Guid? person,short? priority,HttpContext h,DatabaseSession db,CancellationToken ct)=>
        {
            if(priority is not(null or 1 or 2 or 3 or 4)||person==Guid.Empty)throw new ApiFailure(400,"invalid_filter");
            var actor=Actor.From(h.User);var bounds=ReportPeriods.Bounds(period,at??DateTimeOffset.UtcNow);
            return Results.Ok(await db.Run<object>(actor,async(c,tx)=>
            {
                const string sql="""
                WITH states AS (
                 SELECT t.*,coalesce((SELECT tr.to_phase FROM core.task_transition tr WHERE tr.task_id=t.id AND tr.created_at<@start ORDER BY tr.revision DESC LIMIT 1),'draft') AS start_phase,
                  coalesce((SELECT tr.to_phase FROM core.task_transition tr WHERE tr.task_id=t.id AND tr.created_at<@end ORDER BY tr.revision DESC LIMIT 1),'draft') AS end_phase FROM core.task t
                 WHERE (@priority IS NULL OR t.priority=@priority)
                   AND (@person IS NULL OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=t.id AND m.person_id=@person AND m.removed_at IS NULL))
                ) SELECT count(*) FILTER(WHERE created_at<@start AND start_phase NOT IN ('closed','cancelled')),
                 count(*) FILTER(WHERE created_at>=@start AND created_at<@end),
                 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM core.task_transition tr WHERE tr.task_id=states.id AND tr.to_phase='closed' AND tr.created_at>=@start AND tr.created_at<@end)),
                 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM core.task_transition tr WHERE tr.task_id=states.id AND tr.to_phase='cancelled' AND tr.created_at>=@start AND tr.created_at<@end)),
                 count(*) FILTER(WHERE created_at<@end AND end_phase NOT IN ('closed','cancelled')),
                 count(*) FILTER(WHERE due_at>=@start AND due_at<@end AND phase NOT IN ('closed','cancelled')),
                 count(*) FILTER(WHERE due_at<now() AND phase NOT IN ('closed','cancelled')),
                 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=states.id AND m.removed_at IS NULL AND m.acknowledged_at IS NULL)),
                 (SELECT count(*) FROM core.obstacle o WHERE o.resolved_at IS NULL AND o.task_id IN (SELECT id FROM states)),
                 count(*) FILTER(WHERE phase='draft'),count(*) FILTER(WHERE phase='assigned'),count(*) FILTER(WHERE phase='active'),count(*) FILTER(WHERE phase='review'),count(*) FILTER(WHERE phase='closed'),count(*) FILTER(WHERE phase='cancelled'),
                 count(*) FILTER(WHERE priority=1 AND phase NOT IN ('closed','cancelled')),count(*) FILTER(WHERE priority=2 AND phase NOT IN ('closed','cancelled')),count(*) FILTER(WHERE priority=3 AND phase NOT IN ('closed','cancelled')),count(*) FILTER(WHERE priority=4 AND phase NOT IN ('closed','cancelled')),
                 (SELECT count(*) FROM core.obstacle o WHERE o.resolved_at IS NULL AND o.severity>=3 AND o.task_id IN (SELECT id FROM states)),
                 (SELECT count(*) FROM core.expense e WHERE e.state='submitted' AND e.task_id IN (SELECT id FROM states)),
                 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM core.task_transition tr WHERE tr.task_id=states.id AND tr.to_phase='closed' AND tr.created_at>=@start AND tr.created_at<@end) AND closed_at<=due_at)
                FROM states
                """;
                await using var cmd=new NpgsqlCommand(sql,c,tx);cmd.Parameters.AddWithValue("priority",NpgsqlTypes.NpgsqlDbType.Smallint,priority??(object)DBNull.Value);cmd.Parameters.AddWithValue("person",NpgsqlTypes.NpgsqlDbType.Uuid,person??(object)DBNull.Value);cmd.Parameters.AddWithValue("start",bounds.Start.UtcDateTime);cmd.Parameters.AddWithValue("end",bounds.End.UtcDateTime);await using var rd=await cmd.ExecuteReaderAsync(ct);await rd.ReadAsync(ct);
                return new{period,start=bounds.Start,end=bounds.End,opening=rd.GetInt64(0),newTasks=rd.GetInt64(1),closed=rd.GetInt64(2),cancelled=rd.GetInt64(3),closing=rd.GetInt64(4),due=rd.GetInt64(5),overdue=rd.GetInt64(6),unacknowledged=rd.GetInt64(7),openObstacles=rd.GetInt64(8),
                    // Each task is counted once regardless of how many members it has; amounts stay encrypted and are totalled client-side.
                    breakdown=new{phases=new{draft=rd.GetInt64(9),assigned=rd.GetInt64(10),active=rd.GetInt64(11),review=rd.GetInt64(12),closed=rd.GetInt64(13),cancelled=rd.GetInt64(14)},openByPriority=new[]{rd.GetInt64(15),rd.GetInt64(16),rd.GetInt64(17),rd.GetInt64(18)},urgentObstacles=rd.GetInt64(19),pendingExpenses=rd.GetInt64(20),closedOnTime=rd.GetInt64(21)},filters=new{person,priority}};
            },ct));
        }).RequireAuthorization("reports.read");
        routes.MapPost("/api/v1/reports/exports",async(ReportExportRequest q,HttpContext h,DatabaseSession db,CancellationToken ct)=>{
            if(q.Format is not("pdf" or "xlsx"))throw new ApiFailure(400,"invalid_export_format");ReportPeriods.Bounds(q.Period,q.At);var a=Actor.From(h.User);var id=Guid.CreateVersion7();await db.Run(a,async(c,tx)=>{await using var cmd=new NpgsqlCommand("INSERT INTO core.audit_event(actor_device,action,entity_type,entity_id,context) VALUES(@d,'report.export.requested','report',@id,jsonb_build_object('period',@period::text,'format',@format::text,'at',@at::timestamptz))",c,tx);cmd.Parameters.AddWithValue("d",a.DeviceId);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("period",q.Period);cmd.Parameters.AddWithValue("format",q.Format);cmd.Parameters.AddWithValue("at",q.At.UtcDateTime);await cmd.ExecuteNonQueryAsync(ct);return true;},ct);return Results.Ok(new{id});
        }).RequireAuthorization("reports.export");
        return routes;
    }
}
public sealed record ReportExportRequest(string Period,string Format,DateTimeOffset At);
