using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Npgsql;

// Direct SQL performance fixtures only. This program neither starts nor bypasses API authentication.
var output = args.FirstOrDefault() ?? "tests/Performance/results";
Directory.CreateDirectory(output);
var database = Environment.GetEnvironmentVariable("PERF_PGDATABASE") ?? throw new Exception("PERF_PGDATABASE required");
if (!database.StartsWith("gov_task_perf_", StringComparison.Ordinal)) throw new Exception("Only dedicated gov_task_perf_* databases allowed");
var host = Environment.GetEnvironmentVariable("PERF_PGHOST") ?? throw new Exception("PERF_PGHOST required");
var port = int.Parse(Environment.GetEnvironmentVariable("PERF_PGPORT") ?? "55439");
string Connection(string user) => new NpgsqlConnectionStringBuilder
{ Host = host, Port = port, Database = database, Username = user, Pooling = false, CommandTimeout = 120 }.ConnectionString;
string Id(string prefix, int n) => new Guid(MD5.HashData(Encoding.UTF8.GetBytes(prefix + n)).AsSpan(), bigEndian: true).ToString();
string Bind(int user) => $"SELECT auth.bind_session('{Id("perf-user-", user)}','{Id("perf-device-", user)}','{Id("perf-session-", user)}')";
async Task<object?> Scalar(NpgsqlConnection c, string sql, NpgsqlTransaction? tx = null)
{
    await using var command = new NpgsqlCommand(sql, c, tx);
    return await command.ExecuteScalarAsync();
}
await using var admin = new NpgsqlConnection(Connection(Environment.UserName));
await admin.OpenAsync();
var metadataSql = """
SELECT jsonb_build_object(
 'version',version(),'shared_buffers',current_setting('shared_buffers'),
 'work_mem',current_setting('work_mem'),'effective_cache_size',current_setting('effective_cache_size'),
 'max_connections',current_setting('max_connections'),'jit',current_setting('jit'),
 'migrations',(SELECT jsonb_agg(version ORDER BY version) FROM core.schema_version),
 'counts',jsonb_build_object('tasks',(SELECT count(*) FROM core.task),'members',(SELECT count(*) FROM core.task_member),
 'reminders',(SELECT count(*) FROM jobs.reminder),'packets',(SELECT count(*) FROM core.packet),
 'users',(SELECT count(*) FROM auth.app_user),'devices',(SELECT count(*) FROM auth.device),'sessions',(SELECT count(*) FROM auth.session)),
 'roles',(SELECT jsonb_agg(jsonb_build_object('role',rolname,'superuser',rolsuper,'bypass_rls',rolbypassrls))
 FROM pg_roles WHERE rolname IN ('test_runtime','test_scheduler')),
 'runtime_owns_tables',EXISTS(SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
 WHERE r.rolname='test_runtime' AND c.relnamespace IN ('core'::regnamespace,'auth'::regnamespace,'jobs'::regnamespace)),
 'indexes',(SELECT jsonb_agg(indexdef ORDER BY schemaname,tablename,indexname) FROM pg_indexes WHERE schemaname IN ('core','jobs')))
""";
using var metaDoc = JsonDocument.Parse((string)(await Scalar(admin, metadataSql))!);
var meta = metaDoc.RootElement.Clone();
if (meta.GetProperty("runtime_owns_tables").GetBoolean() || meta.GetProperty("roles").EnumerateArray().Any(r => r.GetProperty("superuser").GetBoolean() || r.GetProperty("bypass_rls").GetBoolean()))
    throw new Exception("Unsafe benchmark role");
var counts = meta.GetProperty("counts");
if (counts.GetProperty("tasks").GetInt32() != 10000 || counts.GetProperty("members").GetInt32() != 20000 ||
    counts.GetProperty("reminders").GetInt32() != 60000 || counts.GetProperty("packets").GetInt32() != 100000)
    throw new Exception("Incorrect synthetic dataset size");
await using var runtime = new NpgsqlConnection(Connection("test_runtime"));
await using var scheduler = new NpgsqlConnection(Connection("test_scheduler"));
await runtime.OpenAsync();
await scheduler.OpenAsync();
await Scalar(runtime, "SET statement_timeout='120s'");
await Scalar(scheduler, "SET statement_timeout='120s'");
// Literal NULL optional phase and a mid-dataset cursor model the API's custom parameter plan.
var metadataPage = $"""
SELECT id,public_reference,phase::text,priority,due_at,revision FROM core.task
WHERE (NULL::text IS NULL OR phase::text=NULL::text)
AND ('2026-12-04 11:20:00+00'::timestamptz IS NULL OR (due_at,id)>
('2026-12-04 11:20:00+00'::timestamptz,'{Id("perf-task-",5000)}'::uuid))
ORDER BY due_at,id LIMIT 100
""";
var packets = $"""
SELECT id,epoch,sequence_no,sealed_payload FROM core.packet
WHERE task_id='{Id("perf-task-",1)}'::uuid AND channel='WORK' AND sequence_no>500
ORDER BY sequence_no LIMIT 100
""";
// Exact dispatch_due body expanded to expose the worker's real index and write plans.
const string worker = """
WITH due AS (
 SELECT id,recipient_id,task_id FROM jobs.reminder
 WHERE run_at<=now() AND completed_at IS NULL AND cancelled_at IS NULL
 AND (lease_until IS NULL OR lease_until<now())
 ORDER BY run_at,id LIMIT 100 FOR UPDATE SKIP LOCKED
), emitted AS (
 INSERT INTO jobs.outbox(recipient_id,task_id,reminder_id)
 SELECT recipient_id,task_id,id FROM due ON CONFLICT(reminder_id) DO NOTHING
), done AS (
 UPDATE jobs.reminder SET completed_at=now(),lease_until=NULL,attempts=attempts+1
 WHERE id IN(SELECT id FROM due) RETURNING id
) SELECT count(*) FROM done
""";
// Negative control: employee 1 is not a task-1 member and has no channel-device link.
await using (var tx = await runtime.BeginTransactionAsync())
{
    await Scalar(runtime, Bind(1), tx);
    if (Convert.ToInt64(await Scalar(runtime, $"SELECT count(*) FROM core.packet WHERE task_id='{Id("perf-task-",1)}'", tx)) != 0)
        throw new Exception("Packet RLS negative control failed");
    await tx.RollbackAsync();
}
var cases = new[] {
    new QueryCase("metadata_principal_page100", runtime, 0, metadataPage, false),
    new QueryCase("metadata_employee_page100", runtime, 2, metadataPage, false),
    new QueryCase("packet_employee_page100", runtime, 2, packets, false),
    new QueryCase("reminder_worker_batch100", scheduler, null, worker, true)
};
var all = new List<object>();
var summaries = new List<object>();
double Percentile(double[] ordered, double p) => ordered[(int)Math.Ceiling(p * ordered.Length) - 1];
foreach (var item in cases)
{
    var samples = new List<Measurement>();
    for (int i = 0; i < 36; i++)
    {
        JsonElement plan;
        await using (var tx = await item.Connection.BeginTransactionAsync())
        {
            if (item.User is int u) await Scalar(item.Connection, Bind(u), tx);
            using var doc = JsonDocument.Parse((string)(await Scalar(item.Connection,
                "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + item.Sql, tx))!);
            plan = doc.RootElement[0].Clone();
            var rows = plan.GetProperty("Plan").GetProperty("Actual Rows").GetDouble();
            if (rows != (item.Worker ? 1 : 100)) throw new Exception($"Unexpected rows for {item.Name}: {rows}");
            if (item.Worker && Convert.ToInt64(await Scalar(item.Connection, "SELECT count(*) FROM jobs.outbox", tx)) != 100)
                throw new Exception("Worker did not emit 100 notifications");
            await tx.RollbackAsync();
        }
        // Independent real query, including begin, live-session bind, row transfer, consume and rollback.
        // Persistent connection excludes connection setup, TLS, HTTP, API serialization and crypto.
        var timer = Stopwatch.StartNew();
        await using (var tx = await item.Connection.BeginTransactionAsync())
        {
            if (item.User is int u) await Scalar(item.Connection, Bind(u), tx);
            await using var cmd = new NpgsqlCommand(item.Sql, item.Connection, tx);
            await using var reader = await cmd.ExecuteReaderAsync();
            int rows = 0;
            while (await reader.ReadAsync())
            {
                rows++;
                for (int column = 0; column < reader.FieldCount; column++) _ = reader.GetValue(column);
                if (item.Worker && reader.GetInt64(0) != 100) throw new Exception("Worker batch mismatch");
            }
            if (rows != (item.Worker ? 1 : 100)) throw new Exception("Client row mismatch");
            await reader.DisposeAsync();
            await tx.RollbackAsync();
        }
        timer.Stop();
        samples.Add(new Measurement(i, i == 0 ? "first_observed" : "warm", plan.GetProperty("Execution Time").GetDouble(),
            plan.GetProperty("Planning Time").GetDouble(), timer.Elapsed.TotalMilliseconds, plan));
    }
    var warm = samples.Skip(1).ToArray();
    var dbTimes = warm.Select(s => s.DatabaseExecutionMs).Order().ToArray();
    var clientTimes = warm.Select(s => s.ClientTransactionMs).Order().ToArray();
    summaries.Add(new { name = item.Name, warmSamples = warm.Length,
        firstDatabaseExecutionMs = samples[0].DatabaseExecutionMs, firstClientTransactionMs = samples[0].ClientTransactionMs,
        databaseMedianMs = Percentile(dbTimes, .5), databaseP95Ms = Percentile(dbTimes, .95),
        clientMedianMs = Percentile(clientTimes, .5), clientP95Ms = Percentile(clientTimes, .95) });
    all.Add(new { name = item.Name, sql = item.Sql, samples });
    Console.WriteLine(JsonSerializer.Serialize(summaries[^1]));
}
string Hardware(string command, string arguments)
{
    using var process = Process.Start(new ProcessStartInfo(command, arguments) { RedirectStandardOutput = true })!;
    var text = process.StandardOutput.ReadToEnd().Trim();
    process.WaitForExit();
    return text;
}
var report = new { recordedAtUtc = DateTimeOffset.UtcNow, database, metadata = meta,
    hardware = new { uname = Hardware("uname", "-a"), sysctl = Hardware("sysctl", "hw.memsize hw.ncpu hw.model") },
    methodology = "36 paired observations per case: first observed + 35 warm. No cache flush/restart; seed/ANALYZE and controls precede measurements. PostgreSQL EXPLAIN execution time is separate from independent persistent-Npgsql transaction latency. Worker writes always rolled back. Nearest-rank p95. Single client, no HTTP/TLS/crypto/production claim.",
    negativeControl = "Nonmember employee packet visibility zero; runtime not table owner, superuser or BYPASSRLS.",
    summaries, cases = all };
await File.WriteAllTextAsync(Path.Combine(output, "benchmark.json"), JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }));
await File.WriteAllTextAsync(Path.Combine(output, "summary.json"), JsonSerializer.Serialize(new { report.recordedAtUtc, database, metadata = meta, report.hardware, summaries }, new JsonSerializerOptions { WriteIndented = true }));

record QueryCase(string Name, NpgsqlConnection Connection, int? User, string Sql, bool Worker);
record Measurement(int Index, string CacheState, double DatabaseExecutionMs, double PlanningMs, double ClientTransactionMs, JsonElement Plan);
