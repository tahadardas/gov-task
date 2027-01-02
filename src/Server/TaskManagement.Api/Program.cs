using System.Net;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Auth;
using TaskManagement.Api.Features.Tasks;
using TaskManagement.Api.Features.Operations;
using TaskManagement.Api.Features.Reports;
using TaskManagement.Api.Features.Realtime;
using TaskManagement.Api.Features.Scheduling;

var builder=WebApplication.CreateBuilder(args);
var key=Convert.FromBase64String(builder.Configuration["Jwt:Key"]??throw new InvalidOperationException("Provide external Jwt:Key (base64, >=32 bytes)."));
if(key.Length<32)throw new InvalidOperationException("Jwt:Key must contain at least 32 random bytes.");
var connection=builder.Configuration.GetConnectionString("TaskDb")??throw new InvalidOperationException("TaskDb is required.");
var identity=builder.Configuration.GetConnectionString("IdentityDb")??throw new InvalidOperationException("IdentityDb is required.");
if(new NpgsqlConnectionStringBuilder(connection).Username==new NpgsqlConnectionStringBuilder(identity).Username)throw new InvalidOperationException("Separate runtime and identity database accounts are required.");
var scheduler=builder.Configuration.GetConnectionString("SchedulerDb");
var auditConnection=builder.Configuration.GetConnectionString("AuditDb");
if(!string.IsNullOrWhiteSpace(auditConnection)&&new[]{connection,identity,scheduler}.Where(x=>!string.IsNullOrWhiteSpace(x)).Any(x=>new NpgsqlConnectionStringBuilder(x!).Username==new NpgsqlConnectionStringBuilder(auditConnection).Username))throw new InvalidOperationException("AuditDb must use a separate read-only audit account.");
if(!string.IsNullOrWhiteSpace(scheduler)&&new[]{new NpgsqlConnectionStringBuilder(connection).Username,new NpgsqlConnectionStringBuilder(identity).Username}.Contains(new NpgsqlConnectionStringBuilder(scheduler).Username))throw new InvalidOperationException("Scheduler must use a separate database account.");
var origin=builder.Configuration["Security:PublicOrigin"];
if(!Uri.TryCreate(origin,UriKind.Absolute,out var publicOrigin)||publicOrigin.Scheme!="https"||publicOrigin.AbsolutePath!="/"||!string.IsNullOrEmpty(publicOrigin.UserInfo)||!string.IsNullOrEmpty(publicOrigin.Query)||!string.IsNullOrEmpty(publicOrigin.Fragment))throw new InvalidOperationException("Security:PublicOrigin must be an HTTPS origin.");
var keyDirectory=builder.Configuration["Security:KeyRingPath"]??throw new InvalidOperationException("External Security:KeyRingPath required.");
if(!builder.Environment.IsDevelopment()&&(!Path.IsPathFullyQualified(keyDirectory)||!Directory.Exists(keyDirectory)))throw new InvalidOperationException("Provision a protected external DataProtection key directory before Production.");
builder.WebHost.ConfigureKestrel(k=>k.Limits.MaxRequestBodySize=36*1024*1024);
builder.Services.AddProblemDetails(o=>o.CustomizeProblemDetails=c=>{c.ProblemDetails.Detail=null;c.ProblemDetails.Extensions.Clear();});
builder.Services.ConfigureHttpJsonOptions(o=>{o.SerializerOptions.RespectNullableAnnotations=true;o.SerializerOptions.RespectRequiredConstructorParameters=true;});
builder.Services.AddOpenApi();
builder.Services.AddDataProtection().SetApplicationName("GovTask").PersistKeysToFileSystem(new DirectoryInfo(keyDirectory));
builder.Services.AddSingleton<NpgsqlDataSource>(_=>NpgsqlDataSource.Create(connection));
builder.Services.AddSingleton<DatabaseSession>();builder.Services.AddSingleton<TaskRepository>();builder.Services.AddSingleton<IdentityService>();
builder.Services.AddSingleton<OperationRepository>();builder.Services.AddSingleton<QueueRepository>();
builder.Services.AddSingleton<CryptoEnrollmentService>();
builder.Services.AddSingleton<PermissionService>();builder.Services.AddSingleton<IAuthorizationHandler,PermissionHandler>();
builder.Services.AddSingleton<AuditReader>();
builder.Services.AddSignalR(o=>{o.MaximumReceiveMessageSize=4096;o.EnableDetailedErrors=false;o.MaximumParallelInvocationsPerClient=1;});
builder.Services.AddGovTaskScheduling(builder.Configuration);
builder.Services.AddAuthentication(o=>{o.DefaultScheme="session";o.DefaultChallengeScheme="session";})
 .AddPolicyScheme("session","session",o=>o.ForwardDefaultSelector=h=>h.Request.Headers.Authorization.ToString().StartsWith("Bearer ",StringComparison.OrdinalIgnoreCase)?"bearer":"web")
 .AddCookie("web",o=>
 {
     o.Cookie.Name="__Host-GovTask";o.Cookie.HttpOnly=true;o.Cookie.SecurePolicy=CookieSecurePolicy.Always;o.Cookie.SameSite=SameSiteMode.Strict;o.Cookie.Path="/";o.ExpireTimeSpan=TimeSpan.FromMinutes(15);o.SlidingExpiration=false;
     o.Events.OnRedirectToLogin=h=>{h.Response.StatusCode=401;return Task.CompletedTask;};o.Events.OnRedirectToAccessDenied=h=>{h.Response.StatusCode=403;return Task.CompletedTask;};
     o.Events.OnValidatePrincipal=async h=>{if(h.Principal is null||!await h.HttpContext.RequestServices.GetRequiredService<IdentityService>().Validate(h.Principal,h.HttpContext.RequestAborted))h.RejectPrincipal();};
 })
 .AddJwtBearer("bearer",o=>
 {
     o.MapInboundClaims=false;
     o.TokenValidationParameters=new(){ValidateIssuerSigningKey=true,IssuerSigningKey=new SymmetricSecurityKey(key),ValidateIssuer=true,ValidIssuer="gov-task",ValidateAudience=true,ValidAudience="gov-task-clients",ValidateLifetime=true,ClockSkew=TimeSpan.FromSeconds(10),ValidAlgorithms=[SecurityAlgorithms.HmacSha256]};
     o.Events=new JwtBearerEvents{OnTokenValidated=async h=>{if(h.Principal is null||!await h.HttpContext.RequestServices.GetRequiredService<IdentityService>().Validate(h.Principal,h.HttpContext.RequestAborted))h.Fail("invalid session");}};
 });
builder.Services.AddAuthorization(o=>{o.FallbackPolicy=new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build();o.AddPolicy("manager",p=>p.RequireRole("principal","manager"));foreach(var code in PermissionService.Codes)o.AddPolicy(code,p=>p.RequireAuthenticatedUser().AddRequirements(new PermissionRequirement(code)));});
builder.Services.AddAntiforgery(o=>{o.HeaderName="X-CSRF-Token";o.Cookie.Name="__Host-GovTask-CSRF";o.Cookie.SecurePolicy=CookieSecurePolicy.Always;o.Cookie.SameSite=SameSiteMode.Strict;});
builder.Services.AddRateLimiter(o=>
 {
     o.RejectionStatusCode=429;
     // Authenticated traffic is budgeted per user (not per shared LAN/NAT/proxy address); anonymous traffic stays per IP and much tighter.
     o.GlobalLimiter=PartitionedRateLimiter.Create<HttpContext,string>(h=>
     {
         var user=h.User.Identity?.IsAuthenticated==true?h.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value:null;
         return user is not null
             ?RateLimitPartition.GetTokenBucketLimiter("u:"+user,_=>new(){TokenLimit=300,TokensPerPeriod=180,ReplenishmentPeriod=TimeSpan.FromMinutes(1),AutoReplenishment=true,QueueLimit=0})
             :RateLimitPartition.GetTokenBucketLimiter("ip:"+(h.Connection.RemoteIpAddress?.ToString()??"unknown"),_=>new(){TokenLimit=60,TokensPerPeriod=30,ReplenishmentPeriod=TimeSpan.FromMinutes(1),AutoReplenishment=true,QueueLimit=0});
     });
     o.OnRejected=(ctx,_)=>{if(ctx.Lease.TryGetMetadata(MetadataName.RetryAfter,out var wait))ctx.HttpContext.Response.Headers.RetryAfter=((int)Math.Ceiling(wait.TotalSeconds)).ToString(System.Globalization.CultureInfo.InvariantCulture);return ValueTask.CompletedTask;};
      o.AddPolicy("login",h=>RateLimitPartition.GetFixedWindowLimiter(h.Connection.RemoteIpAddress?.ToString()??"unknown",_=>new(){PermitLimit=10,Window=TimeSpan.FromMinutes(1),QueueLimit=0}));
      o.AddPolicy("identity-step-up",h=>RateLimitPartition.GetFixedWindowLimiter(h.Connection.RemoteIpAddress?.ToString()??"unknown",_=>new(){PermitLimit=10,Window=TimeSpan.FromMinutes(1),QueueLimit=0}));
 });
builder.Services.Configure<ForwardedHeadersOptions>(o=>
 {
     o.ForwardedHeaders=ForwardedHeaders.XForwardedFor|ForwardedHeaders.XForwardedProto;o.ForwardLimit=1;
     o.KnownIPNetworks.Clear();o.KnownProxies.Clear();
     foreach(var proxy in builder.Configuration.GetSection("Security:TrustedProxies").Get<string[]>()??[])o.KnownProxies.Add(IPAddress.Parse(proxy));
 });
// No production CORS: Web and API share one origin. No access-token query strings.
var app=builder.Build();
if(args.Contains("--bootstrap"))
{
    var input=await Console.In.ReadToEndAsync();var q=System.Text.Json.JsonSerializer.Deserialize<ProvisionUserRequest>(input,new System.Text.Json.JsonSerializerOptions{PropertyNameCaseInsensitive=true})??throw new InvalidOperationException("Read provisioning JSON from stdin.");
    var id=await app.Services.GetRequiredService<IdentityService>().Provision(q,null,true,CancellationToken.None);Console.WriteLine($"Provisioned principal {id}");return;
}
if(!builder.Environment.IsDevelopment())
{
    await RuntimeGuard.Check(connection,"rt_api",CancellationToken.None);await RuntimeGuard.Check(identity,"rt_identity",CancellationToken.None);
    if(string.IsNullOrWhiteSpace(scheduler))throw new InvalidOperationException("Production requires an independently configured SchedulerDb.");
    await RuntimeGuard.Check(scheduler,"rt_scheduler",CancellationToken.None);
    if(!string.IsNullOrWhiteSpace(auditConnection)){await RuntimeGuard.Check(auditConnection,"rt_audit",CancellationToken.None);await AuditReader.Guard(auditConnection,CancellationToken.None);}
}
app.Use(async(h,next)=>
{
    try{await next(h);}catch(ApiFailure e){h.Response.StatusCode=e.Status;await h.Response.WriteAsJsonAsync(new{code=e.Code});}
    catch(AntiforgeryValidationException){h.Response.StatusCode=400;await h.Response.WriteAsJsonAsync(new{code="csrf_validation_failed"});}
    catch(PostgresException e)when(e.SqlState is "42501" or "40001" or "23505" or "22023" or "23503" or "28000"){h.Response.StatusCode=e.SqlState switch{"42501"=>403,"28000"=>401,"22023" or "23503"=>400,_=>409};await h.Response.WriteAsJsonAsync(new{code="database_constraint_or_permission"});}
    catch(NpgsqlException){h.Response.StatusCode=503;await h.Response.WriteAsJsonAsync(new{code="database_unavailable"});}
    catch(Exception e)when(e is not OperationCanceledException){app.Logger.LogError("Unhandled request failure of type {Type}; trace {Trace}",e.GetType().Name,h.TraceIdentifier);h.Response.StatusCode=500;await h.Response.WriteAsJsonAsync(new{code="internal_error"});}
});
// Empty proxy allowlists must not mean "trust everybody".
if((builder.Configuration.GetSection("Security:TrustedProxies").Get<string[]>()??[]).Length>0)app.UseForwardedHeaders();
app.Use(async(h,next)=>
{
    h.Response.Headers["X-Content-Type-Options"]="nosniff";h.Response.Headers["X-Frame-Options"]="DENY";h.Response.Headers["Referrer-Policy"]="no-referrer";
    h.Response.Headers["Permissions-Policy"]="camera=(self), microphone=(self), geolocation=(), payment=(), usb=()";
    h.Response.Headers["Content-Security-Policy"]="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; require-trusted-types-for 'script'; trusted-types gov-task-worker";
    h.Response.Headers["Cache-Control"]="no-store";
    if(h.Request.Path!="/health/live"&&!string.Equals(h.Request.Host.Value,publicOrigin.Authority,StringComparison.OrdinalIgnoreCase)){h.Response.StatusCode=400;return;}
    if(!h.Request.IsHttps&&h.Request.Path!="/health/live"){h.Response.StatusCode=400;await h.Response.WriteAsJsonAsync(new{code="https_required"});return;}
    if(h.Request.Headers.TryGetValue("Origin",out var sentOrigin)&&sentOrigin.ToString()!=publicOrigin.GetLeftPart(UriPartial.Authority)){h.Response.StatusCode=403;return;}
    await next(h);
});
if(!app.Environment.IsDevelopment())app.UseHsts();
// Public, immutable build assets are explicit exceptions, not a blanket API exception; they do not consume API budgets.
app.UseWhen(h=>h.Request.Path=="/"||h.Request.Path=="/index.html"||h.Request.Path=="/eagle-gold.png"||h.Request.Path.StartsWithSegments("/assets")||h.Request.Path.StartsWithSegments("/crypto")||h.Request.Path.StartsWithSegments("/fonts"),branch=>{branch.UseDefaultFiles();branch.UseStaticFiles();});
app.UseRouting();app.UseAuthentication();app.UseRateLimiter();app.UseAuthorization();
app.Use(async(h,next)=>{if(HttpMethods.IsPost(h.Request.Method)||HttpMethods.IsPut(h.Request.Method)||HttpMethods.IsDelete(h.Request.Method)||HttpMethods.IsPatch(h.Request.Method)){if(h.Request.Cookies.ContainsKey("__Host-GovTask"))await h.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(h);}await next(h);});
app.MapGet("/health/live",()=>Results.Ok(new{status="live"})).AllowAnonymous();
app.MapGet("/health/ready",async(NpgsqlDataSource ds,CancellationToken ct)=>{await using var cmd=ds.CreateCommand("SELECT version FROM core.schema_version WHERE version=21");return await cmd.ExecuteScalarAsync(ct) is null?Results.StatusCode(503):Results.Ok(new{status="ready"});}).AllowAnonymous();
app.MapAuthEndpoints();app.MapIdentityRecoveryEndpoints();app.MapCryptoEnrollmentEndpoints();app.MapTaskEndpoints();app.MapMembershipEndpoints();app.MapAttachmentEndpoints();app.MapOperationEndpoints();app.MapQueueEndpoints();app.MapGovTaskScheduling();app.MapReportEndpoints();app.MapAuditEndpoints();
app.MapHub<UpdatesHub>("/api/v1/updates",o=>o.CloseOnAuthenticationExpiration=true).RequireAuthorization();
app.MapOpenApi("/api/v1/openapi/{documentName}.json").RequireAuthorization("manager");
foreach(var path in new[]{"/login","/dashboard","/tasks","/tasks/{id:guid}","/calendar","/reminders","/chats","/obstacles","/finance","/reports","/users","/permissions","/devices","/audit","/settings","/crypto"})app.MapGet(path,()=>Results.File(Path.Combine(app.Environment.WebRootPath??Path.Combine(app.Environment.ContentRootPath,"wwwroot"),"index.html"),"text/html")).AllowAnonymous();
app.Run();
public partial class Program { }
