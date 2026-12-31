using Npgsql;
using TaskManagement.Api.Features.Scheduling;

namespace TaskManagement.Api.Features.Operations;

public sealed class ReminderWorker(SchedulerDatabase database, OutboxPublisher publisher, ILogger<ReminderWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await database.ValidateRole(stoppingToken);
        var failures = 0;
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var command = database.Source.CreateCommand("SELECT jobs.dispatch_due(100); SELECT auth.prune_challenges()");
                await command.ExecuteScalarAsync(stoppingToken);
                await publisher.PublishBatch(stoppingToken);
                failures = 0;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (NpgsqlException)
            {
                failures = Math.Min(failures + 1, 6);
                logger.LogWarning("Reminder database unavailable; durable jobs and delivery leases retained for retry.");
            }
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(failures == 0 ? 5 : Math.Pow(2, failures)), stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
        }
    }
}
