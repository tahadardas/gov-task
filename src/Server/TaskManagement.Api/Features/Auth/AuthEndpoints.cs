using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Hosting;
using Microsoft.IdentityModel.Tokens;

namespace TaskManagement.Api.Features.Auth;

public static class AuthEndpoints
{
    public static IEndpointRouteBuilder MapLocalAuthEndpoints(this IEndpointRouteBuilder routes, byte[] jwtKey, IWebHostEnvironment environment)
    {
        routes.MapPost("/api/v1/auth/local-token", (HttpContext context) =>
        {
            if (!environment.IsDevelopment() || context.Connection.RemoteIpAddress is not { } remote || !System.Net.IPAddress.IsLoopback(remote)) return Results.NotFound();
            var now = DateTime.UtcNow;
            var claims = new[] { new Claim(JwtRegisteredClaimNames.Sub, "local-manager"), new Claim(ClaimTypes.Name, "Local Manager"), new Claim(ClaimTypes.Role, "manager") };
            var credentials = new SigningCredentials(new SymmetricSecurityKey(jwtKey), SecurityAlgorithms.HmacSha256);
            var token = new JwtSecurityToken("gov-task-local", "gov-task-web", claims, now, now.AddMinutes(30), credentials);
            return Results.Ok(new { accessToken = new JwtSecurityTokenHandler().WriteToken(token), expiresAt = token.ValidTo });
        }).AllowAnonymous();
        return routes;
    }
}
