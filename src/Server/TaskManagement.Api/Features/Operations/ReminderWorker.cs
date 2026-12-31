using Npgsql;
namespace TaskManagement.Api.Features.Operations;
public sealed class ReminderWorker(IConfiguration config,ILogger<ReminderWorker> logger):BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await using var source=NpgsqlDataSource.Create(config.GetConnectionString("SchedulerDb")??throw new InvalidOperationException("SchedulerDb required for worker."));var failures=0;
        while(!stoppingToken.IsCancellationRequested)
        {
            try{await using var command=source.CreateCommand("SELECT jobs.dispatch_due(100); SELECT auth.prune_challenges()");await command.ExecuteScalarAsync(stoppingToken);failures=0;}
            catch(NpgsqlException){failures=Math.Min(failures+1,6);logger.LogWarning("Reminder database unavailable; durable jobs retained for retry.");}
            try{await Task.Delay(TimeSpan.FromSeconds(failures==0?5:Math.Pow(2,failures)),stoppingToken);}catch(OperationCanceledException)when(stoppingToken.IsCancellationRequested){break;}
        }
    }
}
