using System.Security.Claims;
using Microsoft.IdentityModel.Tokens;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using TaskManagement.Api.Features.Auth;
using TaskManagement.Api.Features.Tasks;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddProblemDetails();
var jwtKeyText = builder.Configuration["Jwt:Key"];
if (string.IsNullOrWhiteSpace(jwtKeyText) && !builder.Environment.IsDevelopment()) throw new InvalidOperationException("Jwt:Key is required outside Development.");
var jwtKey = System.Text.Encoding.UTF8.GetBytes(string.IsNullOrWhiteSpace(jwtKeyText) ? Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(64)) : jwtKeyText);
builder.Services.AddSingleton<TaskRepository>();
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options =>
{
    options.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuerSigningKey = true,
        IssuerSigningKey = new SymmetricSecurityKey(jwtKey),
        ValidateIssuer = true,
        ValidIssuer = "gov-task-local",
        ValidateAudience = true,
        ValidAudience = "gov-task-web",
        ValidateLifetime = true,
        ClockSkew = TimeSpan.FromSeconds(15)
    };
});
builder.Services.AddAuthorization();
builder.Services.AddCors(policy => policy.AddPolicy("web", p => p.WithOrigins("http://127.0.0.1:5173", builder.Configuration["LocalLan:AllowedOrigin"] ?? "https://127.0.0.1:8443").AllowAnyHeader().AllowAnyMethod().AllowCredentials()));
builder.Services.Configure<ForwardedHeadersOptions>(options => options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto);

var app = builder.Build();
app.UseExceptionHandler();
app.UseForwardedHeaders();
app.UseHttpsRedirection();
app.UseCors("web");
app.UseAuthentication();
app.UseAuthorization();
app.MapGet("/api/v1/health", () => Results.Ok(new { status = "ok", service = "task-management-api", time = DateTimeOffset.UtcNow }));
app.MapGet("/api/v1/runtime", (IConfiguration config) => Results.Ok(new { mode = config.GetValue<bool>("LocalLan:DevelopmentMode") ? "LocalLan" : "Production", database = "PostgreSQL", content = "E2EE ciphertext only" }));
app.MapLocalAuthEndpoints(jwtKey, builder.Environment);
app.MapTaskEndpoints();
app.Run();

public partial class Program { }
