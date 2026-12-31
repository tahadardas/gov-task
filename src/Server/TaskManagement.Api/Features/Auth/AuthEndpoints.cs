using System.Security.Claims;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Auth;
public sealed record LoginRequest(string UserName,string Password,Guid DeviceId,string Totp,Guid ChallengeId,string DeviceSignature,string Client="web");
public sealed record ProvisionUserRequest(string UserName,string DisplayName,string Password,string Role,string TotpSecret,Guid DeviceId,string DevicePublicKey);
public sealed record ApproveDeviceRequest(Guid UserId,Guid DeviceId,string DevicePublicKey);
public static class AuthEndpoints
{
    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder routes)
    {
        var g=routes.MapGroup("/api/v1/auth").WithTags("Identity");
        g.MapGet("/csrf",(HttpContext h,IAntiforgery af)=>{h.Response.Headers.CacheControl="no-store";return Results.Ok(new{token=af.GetAndStoreTokens(h).RequestToken});}).AllowAnonymous();
        g.MapGet("/challenge",async(Guid deviceId,IdentityService s,CancellationToken ct)=>Results.Ok(await s.Challenge(deviceId,ct))).AllowAnonymous().RequireRateLimiting("login");
        g.MapPost("/login",async(LoginRequest q,HttpContext h,IdentityService s,IAntiforgery af,CancellationToken ct)=>
        {
            if(q.Client is not("web" or "android"))throw new ApiFailure(400,"invalid_client");
            if(q.Client=="web")await af.ValidateRequestAsync(h);
            // Android does not use cookies. A browser-origin request cannot opt out of CSRF.
            if(q.Client=="android"&&h.Request.Headers.ContainsKey("Origin"))throw new ApiFailure(400,"invalid_client");
            var login=await s.Login(q,ct);
            if(q.Client=="android")return Results.Ok(new{accessToken=s.Token(login),expiresAt=login.ExpiresAt});
            await h.SignInAsync("web",s.Principal(login),new AuthenticationProperties{IsPersistent=false,ExpiresUtc=login.ExpiresAt,AllowRefresh=false});
            return Results.Ok(new{expiresAt=login.ExpiresAt});
        }).AllowAnonymous().RequireRateLimiting("login");
        g.MapGet("/me",(HttpContext h)=>{var a=Actor.From(h.User);return Results.Ok(new{a.UserId,a.DeviceId,a.SessionId,a.Role});}).RequireAuthorization();
        g.MapPost("/logout",async(HttpContext h,IdentityService s,CancellationToken ct)=>{await s.Logout(Actor.From(h.User),ct);await h.SignOutAsync("web");return Results.NoContent();}).RequireAuthorization();
        g.MapGet("/users",async(HttpContext h,IdentityService s,CancellationToken ct)=>Results.Ok(await s.Users(Actor.From(h.User),ct))).RequireAuthorization("manager");
        g.MapPost("/users",async(ProvisionUserRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>Results.Created("/api/v1/auth/users",new{id=await s.Provision(q,Actor.From(h.User),false,ct)})).RequireAuthorization("manager");
        g.MapPost("/devices/approve",async(ApproveDeviceRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>{await s.Approve(Actor.From(h.User),q,ct);return Results.NoContent();}).RequireAuthorization("manager");
        g.MapGet("/devices",async(HttpContext h,IdentityService s,CancellationToken ct)=>Results.Ok(await s.Devices(Actor.From(h.User),ct))).RequireAuthorization();
        g.MapDelete("/devices/{id:guid}",async(Guid id,HttpContext h,IdentityService s,CancellationToken ct)=>{await s.Revoke(Actor.From(h.User),id,ct);return Results.NoContent();}).RequireAuthorization();
        g.MapPut("/users/{id:guid}/enabled",async(Guid id,EnabledRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>{await s.Enable(Actor.From(h.User),id,q.Enabled,ct);return Results.NoContent();}).RequireAuthorization("manager");
        g.MapPost("/password",async(ChangePasswordRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>{await s.ChangePassword(Actor.From(h.User),q,ct);await h.SignOutAsync("web");return Results.NoContent();}).RequireAuthorization();
        return routes;
    }
}
public sealed record EnabledRequest(bool Enabled);
public sealed record ChangePasswordRequest(string CurrentPassword,string NewPassword,string Totp);
