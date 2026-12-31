using System.Net;
using System.Net.Http.Json;
using System.Net.WebSockets;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Auth;
using TaskManagement.Api.Features.Operations;
using TaskManagement.Api.Features.Realtime;
using TaskManagement.Api.Features.Scheduling;
using TaskManagement.Api.Features.Tasks;

var adminConnection = Environment.GetEnvironmentVariable("SCHEDULING_TEST_DB")
    ?? throw new InvalidOperationException("SCHEDULING_TEST_DB must identify an isolated, synthetic scheduling database.");
var cs = new NpgsqlConnectionStringBuilder(adminConnection);
if (!cs.Database!.StartsWith("gov_task_scheduling_", StringComparison.Ordinal)) throw new InvalidOperationException("Synthetic DB prefix required.");
string Login(string name) { var b = new NpgsqlConnectionStringBuilder(adminConnection) { Username = name, Password = "" }; return b.ConnectionString; }
await using var admin = NpgsqlDataSource.Create(adminConnection);
await using var scheduler = NpgsqlDataSource.Create(Login("test_scheduler"));
await using var runtime = NpgsqlDataSource.Create(Login("test_runtime"));
var passed = 0;
void Check(bool ok, string label) { if (!ok) throw new Exception("FAIL: " + label); Console.WriteLine("PASS: " + label); passed++; }
async Task<T> Scalar<T>(NpgsqlDataSource db, string sql)
{ await using var cmd = db.CreateCommand(sql); return (T)(await cmd.ExecuteScalarAsync())!; }
async Task Execute(NpgsqlDataSource db, string sql)
{ await using var cmd = db.CreateCommand(sql); await cmd.ExecuteNonQueryAsync(); }
string Id(int n) => $"00000000-0000-0000-0000-{n:000000000000}";
async Task Denied(NpgsqlDataSource db, string sql, string state, string label)
{ try { await Execute(db, sql); Check(false, label); } catch (PostgresException e) { Check(e.SqlState == state, label); } }
string Bind(int user) => $"SELECT auth.bind_session('{Id(user)}','{Id(user+10)}','{Id(user+20)}');";
async Task Reminder(int n, int task, string kind, int recipient=2, int? seconds=null, int count=1, string? run=null)
{
    await Execute(admin, $"INSERT INTO jobs.reminder(id,task_id,recipient_id,kind,run_at,repeat_every_seconds,repeat_count) VALUES('{Id(n)}','{Id(task)}','{Id(recipient)}','{kind}',{run ?? "now()-interval '1 second'"},{seconds?.ToString() ?? "NULL"},{count})");
}

Check(await Scalar<long>(admin,"SELECT count(*) FROM core.schema_version") == 16,"all ordered migrations 001–016 applied to synthetic DB");
await Denied(runtime,"SELECT jobs.dispatch_due(100)","42501","runtime cannot dispatch scheduler jobs");
await Denied(runtime,$"SELECT * FROM auth.live_notification_sessions('{Id(2)}')","42501","runtime cannot enumerate notification sessions");
await Denied(scheduler,"SELECT * FROM auth.session","42501","scheduler cannot read identity tables directly");
await Denied(scheduler,"SELECT * FROM core.expense","42501","scheduler cannot read encrypted financial tables directly");
await Denied(runtime,$"INSERT INTO jobs.reminder(id,task_id,recipient_id,kind,run_at) VALUES('{Id(99)}','{Id(31)}','{Id(2)}','scheduled',now())","42501","runtime direct reminder writes denied");
Check(await Scalar<long>(scheduler,$"SELECT count(*) FROM auth.live_notification_sessions('{Id(2)}')")==1,"approved live session enumerated by narrow definer");
await Execute(admin,$"UPDATE auth.device SET approved_at=NULL WHERE id='{Id(12)}'");
Check(await Scalar<long>(scheduler,$"SELECT count(*) FROM auth.live_notification_sessions('{Id(2)}')")==0,"unapproved device excluded from private session groups");
await Execute(admin,$"UPDATE auth.device SET approved_at=now() WHERE id='{Id(12)}';UPDATE auth.session SET expires_at=now()-interval '1 second' WHERE id='{Id(22)}'");
Check(await Scalar<long>(scheduler,$"SELECT count(*) FROM auth.live_notification_sessions('{Id(2)}')")==0,"expired session excluded from private session groups");
await Execute(admin,$"UPDATE auth.session SET expires_at=now()+interval '1 day',revoked_at=now() WHERE id='{Id(22)}'");
Check(await Scalar<long>(scheduler,$"SELECT count(*) FROM auth.live_notification_sessions('{Id(2)}')")==0,"revoked session excluded from private session groups");
await Execute(admin,$"UPDATE auth.session SET revoked_at=NULL WHERE id='{Id(22)}'");
Check(await Scalar<long>(scheduler,$"SELECT count(*) FROM auth.live_notification_sessions('{Id(4)}')")==0,"disabled user excluded from live groups");
await Execute(admin,$"UPDATE auth.device SET revoked_at=now() WHERE id='{Id(13)}'");
Check(await Scalar<long>(scheduler,$"SELECT count(*) FROM auth.live_notification_sessions('{Id(3)}')")==0,"revoked device excluded from live groups");

await Reminder(101,31,"scheduled"); await Reminder(102,31,"due"); await Reminder(103,31,"unacknowledged");
await Reminder(104,31,"obstacle"); await Reminder(105,34,"review"); await Reminder(106,32,"expense");
await Reminder(107,31,"escalation",1); await Reminder(108,33,"scheduled"); await Reminder(109,35,"due");
await Reminder(110,36,"scheduled"); await Reminder(111,37,"due"); await Reminder(112,31,"review");
Check(await Scalar<int>(scheduler,"SELECT jobs.dispatch_due(100)")==12,"bounded dispatch evaluates all seven reminder kinds");
Check(await Scalar<long>(admin,"SELECT count(*) FROM jobs.outbox")==7,"only eligible conditions create outbox events");
Check(await Scalar<long>(admin,"SELECT count(*) FROM jobs.reminder WHERE last_outcome='skipped' AND completed_at IS NOT NULL")==5,"closed/cancelled/removed/not-yet-due/review-mismatch complete as skipped");
Check(await Scalar<long>(admin,$"SELECT count(*) FROM jobs.outbox WHERE reminder_id='{Id(106)}'")==1,"pending financial expense survives work closure");
Check(await Scalar<int>(scheduler,"SELECT jobs.dispatch_due(100)")==0,"restart-equivalent dispatch does not duplicate events");
await Execute(admin,$"UPDATE core.task_member SET acknowledged_at=now() WHERE task_id='{Id(31)}';UPDATE core.obstacle SET resolved_at=now();UPDATE core.expense SET state='paid'");
await Reminder(116,31,"unacknowledged");await Reminder(117,31,"obstacle");await Reminder(118,32,"expense");
Check(await Scalar<int>(scheduler,"SELECT jobs.dispatch_due(100)")==3,"dispatch reevaluates current acknowledgment, obstacle and financial metadata");
Check(await Scalar<long>(admin,$"SELECT count(*) FROM jobs.outbox WHERE reminder_id IN('{Id(116)}','{Id(117)}','{Id(118)}')")==0,"acknowledged/resolved/paid conditions produce no fake notifications");
await using(var c=await admin.OpenConnectionAsync())
{
    await using var tx=await c.BeginTransactionAsync();
    await using(var role=new NpgsqlCommand("SET LOCAL ROLE rt_backup",c,tx))await role.ExecuteNonQueryAsync();
    await using var history=new NpgsqlCommand("SELECT count(*) FROM jobs.reminder_occurrence",c,tx);
    Check((long)(await history.ExecuteScalarAsync())!>0,"explicit backup grant and forced-RLS policy cover new occurrence history");
    await tx.RollbackAsync();
}
await Reminder(113,31,"scheduled",2,60,10,"now()-interval '190 seconds'");
await Execute(scheduler,"SELECT jobs.dispatch_due(100)");
Check(await Scalar<int>(admin,$"SELECT occurrences_processed FROM jobs.reminder WHERE id='{Id(113)}'")==4,"downtime coalesces four elapsed occurrences");
Check(await Scalar<long>(admin,$"SELECT count(*) FROM jobs.outbox WHERE reminder_id='{Id(113)}'")==1,"one catch-up notification, not a burst");
Check(await Scalar<bool>(admin,$"SELECT run_at>now() AND completed_at IS NULL FROM jobs.reminder WHERE id='{Id(113)}'"),"next UTC run persists after catch-up");
await Execute(admin,$"UPDATE jobs.reminder SET run_at=now()-interval '1 day' WHERE id='{Id(113)}'");
await Execute(scheduler,"SELECT jobs.dispatch_due(100)");
Check(await Scalar<bool>(admin,$"SELECT occurrences_processed=10 AND completed_at IS NOT NULL FROM jobs.reminder WHERE id='{Id(113)}'"),"catch-up honors finite recurrence count");
Check(await Scalar<long>(admin,$"SELECT count(*) FROM jobs.outbox WHERE reminder_id='{Id(113)}'")==2,"unique reminder/occurrence permits recurrence but prevents duplicates");
await Denied(admin,$"INSERT INTO jobs.outbox(recipient_id,task_id,reminder_id,occurrence) VALUES('{Id(2)}','{Id(31)}','{Id(113)}',9)","23505","database enforces unique reminder occurrence");

await Reminder(114,31,"scheduled");
await using(var c=await scheduler.OpenConnectionAsync())
{
    await using var tx=await c.BeginTransactionAsync();
    await using var cmd=new NpgsqlCommand("SELECT jobs.dispatch_due(100)",c,tx);await cmd.ExecuteScalarAsync();await tx.RollbackAsync();
}
Check(await Scalar<long>(admin,$"SELECT count(*) FROM jobs.outbox WHERE reminder_id='{Id(114)}'")==0,"crash rollback leaves no half-created event");
Check(await Scalar<bool>(admin,$"SELECT completed_at IS NULL FROM jobs.reminder WHERE id='{Id(114)}'"),"crash rollback retains due job");
await Reminder(115,31,"scheduled");
await using(var c=await scheduler.OpenConnectionAsync())
{
    await using var tx=await c.BeginTransactionAsync();
    await using(var lockRow=new NpgsqlCommand($"SELECT id FROM jobs.reminder WHERE id='{Id(114)}' FOR UPDATE",c,tx)) await lockRow.ExecuteScalarAsync();
    Check(await Scalar<int>(scheduler,"SELECT jobs.dispatch_due(100)")==1,"concurrent dispatcher skips locked job without waiting");
    await tx.RollbackAsync();
}
Check(await Scalar<int>(scheduler,"SELECT jobs.dispatch_due(100)")==1,"unlocked job recovered in subsequent dispatch");
for(var i=200;i<350;i++)await Reminder(i,31,"scheduled");
var batches=await Task.WhenAll(Scalar<int>(scheduler,"SELECT jobs.dispatch_due(100)"),Scalar<int>(scheduler,"SELECT jobs.dispatch_due(100)"));
Check(batches.Sum()==150 && batches.All(x=>x<=100),"parallel dispatchers share 150 jobs in bounded SKIP LOCKED batches");
Check(await Scalar<long>(admin,"SELECT count(*) FROM jobs.outbox WHERE reminder_id IN(SELECT id FROM jobs.reminder WHERE id>='00000000-0000-0000-0000-000000000200' AND id<'00000000-0000-0000-0000-000000000350')")==150,"parallel dispatcher creates exactly one database event per job");
async Task<List<long>> ClaimIds()
{
    await using var cmd=scheduler.CreateCommand("SELECT id FROM jobs.claim_outbox(100,@token)");cmd.Parameters.AddWithValue("token",Guid.NewGuid());
    await using var reader=await cmd.ExecuteReaderAsync();var ids=new List<long>();while(await reader.ReadAsync())ids.Add(reader.GetInt64(0));return ids;
}
var parallelClaims=await Task.WhenAll(ClaimIds(),ClaimIds());
Check(parallelClaims.All(x=>x.Count<=100) && !parallelClaims[0].Intersect(parallelClaims[1]).Any() && parallelClaims.Sum(x=>x.Count)>100,"concurrent outbox claim batches have disjoint persistent leases");
await Execute(admin,"UPDATE jobs.outbox SET lease_until=now()-interval '1 second' WHERE published_at IS NULL");

var tokenA=Guid.NewGuid();var tokenB=Guid.NewGuid();
var claimed=await Scalar<long>(scheduler,$"SELECT id FROM jobs.claim_outbox(1,'{tokenA}')");
Check(!await Scalar<bool>(scheduler,$"SELECT jobs.finish_outbox({claimed},'{tokenB}',true)"),"wrong lease token cannot publish another worker's event");
await Execute(admin,$"UPDATE jobs.outbox SET lease_until=now()-interval '1 second' WHERE id={claimed}");
Check(await Scalar<long>(scheduler,$"SELECT id FROM jobs.claim_outbox(1,'{tokenB}')")==claimed,"expired lease recovered after restart-equivalent claim");
Check(!await Scalar<bool>(scheduler,$"SELECT jobs.finish_outbox({claimed},'{tokenA}',true)"),"stale crash worker cannot finish reclaimed lease");
Check(await Scalar<bool>(scheduler,$"SELECT jobs.finish_outbox({claimed},'{tokenB}',false)"),"failed publication releases matching lease");
Check(await Scalar<bool>(admin,$"SELECT published_at IS NULL AND next_attempt>now() AND next_attempt<=now()+interval '5 minutes' AND lease_token IS NULL FROM jobs.outbox WHERE id={claimed}"),"failure persists exponential retry with bounded jitter");
await Execute(admin,$"UPDATE jobs.outbox SET next_attempt=now(),attempts=100 WHERE id={claimed}");
await Execute(scheduler,$"SELECT * FROM jobs.claim_outbox(1,'{tokenA}');SELECT jobs.finish_outbox({claimed},'{tokenA}',false)");
Check(await Scalar<bool>(admin,$"SELECT next_attempt<=now()+interval '5 minutes' FROM jobs.outbox WHERE id={claimed}"),"retry cap remains five minutes at high attempt counts");

// Real TLS Kestrel + real UpdatesHub. Test-only principal injection; DB validates the exact live session.
using var rsa=RSA.Create(2048);
var certRequest=new CertificateRequest("CN=localhost",rsa,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
var san=new SubjectAlternativeNameBuilder();san.AddIpAddress(IPAddress.Loopback);certRequest.CertificateExtensions.Add(san.Build());
using var certificate=certRequest.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-1),DateTimeOffset.UtcNow.AddHours(1));
var builder=WebApplication.CreateBuilder(new WebApplicationOptions{EnvironmentName="TestHost"});
builder.Logging.ClearProviders();
builder.Configuration.AddInMemoryCollection(new Dictionary<string,string?>{
 ["ConnectionStrings:SchedulerDb"]=Login("test_scheduler"),["ConnectionStrings:IdentityDb"]=Login("test_identity"),
 ["Jwt:Key"]=Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))});
builder.WebHost.ConfigureKestrel(k=>k.Listen(IPAddress.Loopback,0,l=>l.UseHttps(certificate)));
builder.Services.AddAuthentication("Fixture").AddScheme<AuthenticationSchemeOptions,FixtureAuthentication>("Fixture",_=>{});
builder.Services.AddAuthorization();builder.Services.AddDataProtection();builder.Services.AddSignalR();
builder.Services.AddSingleton(runtime);builder.Services.AddScoped<DatabaseSession>();builder.Services.AddScoped<TaskRepository>();
builder.Services.AddSingleton<IdentityService>();builder.Services.AddScoped<OperationRepository>();
builder.Services.AddScoped<ReminderRepository>();builder.Services.AddSingleton<SchedulerDatabase>();builder.Services.AddSingleton<OutboxPublisher>();
await using var app=builder.Build();
app.Use(async(context,next)=>{try{await next(context);}catch(ApiFailure e){context.Response.StatusCode=e.Status;await context.Response.WriteAsJsonAsync(new{error=e.Code});}});
app.UseAuthentication();app.UseAuthorization();app.MapGovTaskScheduling();app.MapHub<UpdatesHub>("/hub");
app.MapGet("/api/v1/notifications",async(long? after,HttpContext h,OperationRepository r,CancellationToken ct)=>Results.Ok(await r.Notifications(Actor.From(h.User),after??0,ct))).RequireAuthorization();
await app.StartAsync();
var url=app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
using var handler=new HttpClientHandler{ServerCertificateCustomValidationCallback=(_,c,_,_)=>c?.Thumbprint==certificate.Thumbprint};
using var client=new HttpClient(handler){BaseAddress=new Uri(url)};
client.DefaultRequestHeaders.Add("X-Fixture-User","2");
using(var anonymous=new HttpClient(handler,false){BaseAddress=new Uri(url)})
    Check((await anonymous.GetAsync($"/api/v1/tasks/{Id(38)}/reminders")).StatusCode==HttpStatusCode.Unauthorized,"reminder API rejects unauthenticated access");
async Task<HttpResponseMessage> Create(int n,int recipient=2,string kind="scheduled",int? seconds=null,int count=1,string? run=null)
    =>await client.PostAsJsonAsync($"/api/v1/tasks/{Id(38)}/reminders",new{ id=Id(n),runAt=run??DateTimeOffset.UtcNow.AddHours(1).ToString("O"),kind,recipientId=Id(recipient),repeatEverySeconds=seconds,repeatCount=count});
await Denied(runtime,$"BEGIN;{Bind(2)} SELECT jobs.create_reminder('{Id(38)}','{Id(400)}','{Id(1)}','scheduled',now()+interval '1 hour',NULL,1,decode(repeat('01',32),'hex'));COMMIT;","42501","member cannot schedule another recipient by direct definer");
Check((await Create(401,1)).StatusCode==HttpStatusCode.Forbidden,"authenticated API rejects member-to-owner ordinary reminder");
Check((await Create(402,3)).StatusCode==HttpStatusCode.Forbidden,"authenticated API rejects non-member recipient");
Check((await Create(403,1,"escalation")).IsSuccessStatusCode,"member may explicitly escalate to task owner");
Check((await Create(404,2,"scheduled",59,2)).StatusCode==HttpStatusCode.BadRequest,"API rejects recurrence interval under sixty seconds");
Check((await Create(405,2,"scheduled",60,1001)).StatusCode==HttpStatusCode.BadRequest,"API rejects excessive recurrence count");
Check((await Create(406,2,"scheduled",null,2)).StatusCode==HttpStatusCode.BadRequest,"API requires interval for repeating reminders");
var instant=DateTimeOffset.UtcNow.AddHours(2);
Check((await Create(407,2,"scheduled",60,3,instant.ToString("O"))).IsSuccessStatusCode,"member creates own persistent recurrence");
Check((await Create(407,2,"scheduled",60,3,instant.ToOffset(TimeSpan.FromHours(3)).ToString("O"))).IsSuccessStatusCode,"durable actor/key hash normalizes timezone retry");
Check(await Scalar<long>(admin,$"SELECT count(*) FROM core.audit_event WHERE entity_id='{Id(38)}' AND action='reminder.created'")==2,"idempotent retry does not append duplicate creation audit");
Check((await Create(407,2,"scheduled",60,4,instant.ToString("O"))).StatusCode==HttpStatusCode.Conflict,"changed body with same durable key conflicts");
client.DefaultRequestHeaders.Remove("X-Fixture-User");client.DefaultRequestHeaders.Add("X-Fixture-User","1");
Check((await Create(408,2)).IsSuccessStatusCode,"owner creates reminder for active task member");
var ownerRows=await client.GetFromJsonAsync<JsonElement>($"/api/v1/tasks/{Id(38)}/reminders");
Check(ownerRows.GetProperty("items").EnumerateArray().Count()==3,"owner reads all own-task reminders including escalation");
client.DefaultRequestHeaders.Remove("X-Fixture-User");client.DefaultRequestHeaders.Add("X-Fixture-User","2");
var memberRows=await client.GetFromJsonAsync<JsonElement>($"/api/v1/tasks/{Id(38)}/reminders");
Check(memberRows.GetProperty("items").EnumerateArray().Count()==2,"member reads only own recipient rows");
Check((await client.DeleteAsync($"/api/v1/tasks/{Id(38)}/reminders/{Id(407)}")).StatusCode==HttpStatusCode.NoContent,"cancellation atomically retains history");
Check(await Scalar<bool>(admin,$"SELECT cancelled_at IS NOT NULL AND repeat_count=3 FROM jobs.reminder WHERE id='{Id(407)}'"),"cancelled row preserves recurrence configuration");
await Execute(admin,$"INSERT INTO jobs.reminder(id,task_id,recipient_id,kind,run_at,repeat_every_seconds,repeat_count,occurrences_processed) VALUES('{Id(409)}','{Id(38)}','{Id(2)}','due',now()+interval '1 hour',60,10,3)");
await Execute(runtime,$"BEGIN;{Bind(1)} SELECT jobs.reschedule_due('{Id(38)}',interval '1 hour');COMMIT;");
Check(await Scalar<bool>(admin,$"SELECT cancelled_at IS NOT NULL FROM jobs.reminder WHERE id='{Id(409)}'"),"due edit retains cancelled old schedule");
Check(await Scalar<long>(admin,$"SELECT count(*) FROM jobs.reminder WHERE task_id='{Id(38)}' AND kind='due' AND cancelled_at IS NULL AND repeat_every_seconds=60 AND repeat_count=10 AND occurrences_processed=3")==1,"due reschedule copies recurrence and consumed count for other recipient");
await Denied(runtime,$"BEGIN;{Bind(2)} SELECT jobs.reschedule_due('{Id(38)}',interval '1 hour');COMMIT;","42501","member cannot reschedule task-owner schedules");
await Execute(admin,$"INSERT INTO jobs.reminder(id,task_id,recipient_id,kind,run_at) SELECT gen_random_uuid(),'{Id(38)}','{Id(2)}','scheduled',now()+interval '1 hour' FROM generate_series(1,97)");
Check((await Create(410)).StatusCode==HttpStatusCode.Conflict,"one hundred active schedules per task enforced atomically");

// Make old events ineligible for publication, then test an actual websocket payload.
await Execute(admin,"UPDATE jobs.outbox SET published_at=now(),lease_token=NULL,lease_until=NULL");
var offlineId=await Scalar<long>(admin,$"INSERT INTO jobs.outbox(recipient_id,task_id) VALUES('{Id(1)}','{Id(31)}') RETURNING id");
await app.Services.GetRequiredService<OutboxPublisher>().PublishBatch(CancellationToken.None);
Check(await Scalar<bool>(admin,$"SELECT published_at IS NOT NULL AND read_at IS NULL FROM jobs.outbox WHERE id={offlineId}"),"offline client retains durable event without fake delivery/read claim");
using var socket=new ClientWebSocket();
socket.Options.SetRequestHeader("X-Fixture-User","2");
socket.Options.RemoteCertificateValidationCallback=(_,c,_,_)=>c?.GetCertHashString()==certificate.Thumbprint;
using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(15));
await socket.ConnectAsync(new Uri(url.Replace("https://","wss://")+"/hub"),timeout.Token);
await socket.SendAsync(Encoding.UTF8.GetBytes("{\"protocol\":\"json\",\"version\":1}\u001e"),WebSocketMessageType.Text,true,timeout.Token);
async Task<string> Receive() { var buffer=new byte[8192];var result=await socket.ReceiveAsync(buffer,timeout.Token);return Encoding.UTF8.GetString(buffer,0,result.Count); }
Check((await Receive()).Contains("{}"),"real TLS SignalR client completes hub handshake with exact live session");
// Handshake precedes OnConnected completion. An invocation completion is the readiness barrier.
await socket.SendAsync(Encoding.UTF8.GetBytes("{\"type\":1,\"invocationId\":\"ready\",\"target\":\"Subscribe\",\"arguments\":[\""+Id(31)+"\",\"session:forged\"]}\u001e"),WebSocketMessageType.Text,true,timeout.Token);
Check((await Receive()).Contains("invalid_channel"),"client cannot name-join internal session groups; OnConnected readiness confirmed");
var pushId=await Scalar<long>(admin,$"INSERT INTO jobs.outbox(recipient_id,task_id) VALUES('{Id(2)}','{Id(31)}') RETURNING id");
await app.Services.GetRequiredService<SchedulerDatabase>().ValidateRole(timeout.Token);
var insecureConfig=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{["ConnectionStrings:SchedulerDb"]=adminConnection}).Build();
await using(var insecure=new SchedulerDatabase(insecureConfig))
{
    try{await insecure.ValidateRole(timeout.Token);Check(false,"privileged migration account rejected as scheduler connection");}
    catch(InvalidOperationException){Check(true,"privileged migration account rejected as scheduler connection");}
}
await app.Services.GetRequiredService<OutboxPublisher>().PublishBatch(timeout.Token);
var frame=await Receive();
var notification=frame.Split('\u001e').Select(x=>x.Trim()).Where(x=>x.Length>0).Select(x=>JsonDocument.Parse(x)).Single(x=>x.RootElement.TryGetProperty("target",out _));
using(notification)
{
    var payload=notification.RootElement.GetProperty("arguments")[0];
    Check(notification.RootElement.GetProperty("target").GetString()=="notification" && payload.GetProperty("id").GetInt64()==pushId,"real hub routes generic push to private session group");
    Check(payload.EnumerateObject().Select(x=>x.Name).Order().SequenceEqual(new[]{"createdAt","id","message"}) && payload.GetProperty("message").GetString()=="لديك تحديث جديد","push contains only outbox id, generic Arabic message and UTC timestamp");
}
Check(await Scalar<bool>(admin,$"SELECT published_at IS NOT NULL AND read_at IS NULL FROM jobs.outbox WHERE id={pushId}"),"SignalR acceptance marks published, never read or delivered");
var cursor=await client.GetFromJsonAsync<JsonElement>($"/api/v1/notifications?after={pushId-1}");
Check(cursor.GetProperty("items").EnumerateArray().Single().GetProperty("id").GetInt64()==pushId,"persistent notification cursor remains available after push");
client.DefaultRequestHeaders.Remove("X-Fixture-User");client.DefaultRequestHeaders.Add("X-Fixture-User","1");
var otherCursor=await client.GetFromJsonAsync<JsonElement>($"/api/v1/notifications?after={pushId-1}");
Check(otherCursor.GetProperty("items").GetArrayLength()==0,"notification cursor denies another recipient's event");
var failureId=await Scalar<long>(admin,$"INSERT INTO jobs.outbox(recipient_id,task_id) VALUES('{Id(2)}','{Id(31)}') RETURNING id");
// Failure injection exists ONLY in this TestHost harness, never in operational services.
var failingPublisher=new OutboxPublisher(app.Services.GetRequiredService<SchedulerDatabase>(),new FailingHubContext(),NullLogger<OutboxPublisher>.Instance);
await failingPublisher.PublishBatch(timeout.Token);
Check(await Scalar<bool>(admin,$"SELECT published_at IS NULL AND attempts=1 AND lease_token IS NULL AND next_attempt>now() FROM jobs.outbox WHERE id={failureId}"),"TestHost-injected push failure persists retry instead of fake successful publication");
await socket.CloseAsync(WebSocketCloseStatus.NormalClosure,"done",timeout.Token);
await app.StopAsync();
Console.WriteLine($"{passed} scheduling checks passed (real PostgreSQL + TLS SignalR; TestHost-only authentication fixture).");

public sealed class FixtureAuthentication(IOptionsMonitor<AuthenticationSchemeOptions> options,ILoggerFactory logger,UrlEncoder encoder)
    :AuthenticationHandler<AuthenticationSchemeOptions>(options,logger,encoder)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if(!int.TryParse(Request.Headers["X-Fixture-User"],out var user) || user is <1 or >2)
            return Task.FromResult(AuthenticateResult.NoResult());
        string Id(int n)=>$"00000000-0000-0000-0000-{n:000000000000}";
        var claims=new[]{new Claim(ClaimTypes.NameIdentifier,Id(user)),new Claim("device_id",Id(user+10)),
            new Claim("session_id",Id(user+20)),new Claim(ClaimTypes.Role,user==1?"manager":"employee")};
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(new ClaimsIdentity(claims,"Fixture")),Scheme.Name)));
    }
}

public sealed class FailingHubContext : IHubContext<UpdatesHub>
{
    public IHubClients Clients { get; }=new FailingClients();
    public IGroupManager Groups => throw new NotSupportedException("Failure fixture does not manage real groups.");
    private sealed class FailingProxy : IClientProxy
    { public Task SendCoreAsync(string method,object?[] args,CancellationToken cancellationToken=default)=>throw new IOException("TestHost injected transport failure"); }
    private sealed class FailingClients : IHubClients
    {
        private readonly IClientProxy proxy=new FailingProxy();
        public IClientProxy All=>proxy;
        public IClientProxy AllExcept(IReadOnlyList<string> ids)=>proxy;
        public IClientProxy Client(string id)=>proxy;
        public IClientProxy Clients(IReadOnlyList<string> ids)=>proxy;
        public IClientProxy Group(string name)=>proxy;
        public IClientProxy GroupExcept(string name,IReadOnlyList<string> ids)=>proxy;
        public IClientProxy Groups(IReadOnlyList<string> names)=>proxy;
        public IClientProxy User(string id)=>proxy;
        public IClientProxy Users(IReadOnlyList<string> ids)=>proxy;
    }
}
