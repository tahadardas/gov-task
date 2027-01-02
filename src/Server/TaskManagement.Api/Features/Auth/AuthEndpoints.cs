using System.Security.Claims;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using TaskManagement.Api.Database;
using TaskManagement.Api.Features.Tasks;

namespace TaskManagement.Api.Features.Auth;
public sealed record LoginRequest(string UserName,string Password,Guid DeviceId,string Totp,Guid ChallengeId,string DeviceSignature,string Client="web",string? BackupCode = null);
public sealed record ProvisionUserRequest(string UserName,string DisplayName,string Password,string Role,string TotpSecret,Guid DeviceId,string DevicePublicKey);
public sealed record ApproveDeviceRequest(Guid UserId,Guid DeviceId,string DevicePublicKey);
public sealed record DeviceMetadataRequest(string Platform,string DeviceType,string? Manufacturer,string? Model,string? OsName,string? OsVersion,string? AppVersion,string? BrowserName,string? BrowserVersion);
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
            if(q.Client=="android")return Results.Ok(new{accessToken=s.Token(login),refreshToken=login.RefreshToken,expiresAt=login.ExpiresAt,refreshExpiresAt=login.RefreshExpiresAt});
            RefreshCookie(h,login);
            await h.SignInAsync("web",s.Principal(login),new AuthenticationProperties{IsPersistent=false,ExpiresUtc=login.ExpiresAt,AllowRefresh=false});
            return Results.Ok(new{expiresAt=login.ExpiresAt,refreshExpiresAt=login.RefreshExpiresAt});
        }).AllowAnonymous().RequireRateLimiting("login");
        g.MapPost("/refresh",async(RefreshRequest q,HttpContext h,IdentityService s,IAntiforgery af,CancellationToken ct)=>{
            if(q.Client is not("web" or "android"))throw new ApiFailure(400,"invalid_client");
            string token;if(q.Client=="web"){if(q.RefreshToken is not null)throw new ApiFailure(400,"refresh_cookie_only");await af.ValidateRequestAsync(h);token=h.Request.Cookies["__Host-GovTask-Refresh"]??throw new ApiFailure(401,"invalid_refresh");}
            else{if(h.Request.Headers.ContainsKey("Origin"))throw new ApiFailure(400,"invalid_client");token=q.RefreshToken??throw new ApiFailure(401,"invalid_refresh");}
            var login=await s.Refresh(q,token,ct);if(q.Client=="android")return Results.Ok(new{accessToken=s.Token(login),refreshToken=login.RefreshToken,expiresAt=login.ExpiresAt,refreshExpiresAt=login.RefreshExpiresAt});
            RefreshCookie(h,login);await h.SignInAsync("web",s.Principal(login),new AuthenticationProperties{IsPersistent=false,ExpiresUtc=login.ExpiresAt,AllowRefresh=false});return Results.Ok(new{expiresAt=login.ExpiresAt,refreshExpiresAt=login.RefreshExpiresAt});
        }).AllowAnonymous().RequireRateLimiting("login");
        g.MapGet("/me",async(HttpContext h,PermissionService s,CancellationToken ct)=>{var a=Actor.From(h.User);return Results.Ok(new{a.UserId,a.DeviceId,a.SessionId,a.Role,displayName=await s.DisplayName(a,ct),permissions=await s.List(a,ct)});}).RequireAuthorization();
        g.MapGet("/users/{id:guid}/permissions",async(Guid id,HttpContext h,PermissionService s,CancellationToken ct)=>Results.Ok(new{permissions=await s.ListFor(Actor.From(h.User),id,ct)})).RequireAuthorization();
        g.MapPut("/users/{id:guid}/permissions",async(Guid id,PermissionsRequest q,HttpContext h,PermissionService s,CancellationToken ct)=>{await s.Grant(Actor.From(h.User),id,q,ct);return Results.NoContent();}).RequireAuthorization();
        g.MapPut("/users/{id:guid}/profile",async(Guid id,UserProfileRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>{await s.UpdateProfile(Actor.From(h.User),id,q,ct);return Results.NoContent();}).RequireAuthorization("users.manage");
        g.MapPut("/users/{id:guid}/role",async(Guid id,UserRoleRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>Results.Ok(await s.ChangeRole(Actor.From(h.User),id,q,ct))).RequireAuthorization().RequireRateLimiting("identity-step-up");
        g.MapPost("/logout",async(HttpContext h,IdentityService s,CancellationToken ct)=>{await s.Logout(Actor.From(h.User),ct);h.Response.Cookies.Delete("__Host-GovTask-Refresh",new CookieOptions{Secure=true,HttpOnly=true,SameSite=SameSiteMode.Strict,Path="/"});await h.SignOutAsync("web");return Results.NoContent();}).RequireAuthorization();
        g.MapGet("/directory",async(HttpContext h,PermissionService s,CancellationToken ct)=>Results.Ok(await s.Directory(Actor.From(h.User),ct))).RequireAuthorization();
        g.MapGet("/users",async(HttpContext h,IdentityService s,CancellationToken ct)=>Results.Ok(await s.Users(Actor.From(h.User),ct))).RequireAuthorization("users.manage");
        g.MapPost("/users",async(ProvisionUserRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>Results.Created("/api/v1/auth/users",new{id=await s.Provision(q,Actor.From(h.User),false,ct)})).RequireAuthorization("users.manage");
        g.MapPost("/devices/approve",async(ApproveDeviceRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>{await s.Approve(Actor.From(h.User),q,ct);return Results.NoContent();}).RequireAuthorization("devices.manage");
        g.MapGet("/devices",async(HttpContext h,IdentityService s,PermissionService p,CancellationToken ct)=>{var a=Actor.From(h.User);return Results.Ok(await s.Devices(a,ct,await p.Has(a,"devices.manage",ct)));}).RequireAuthorization();
        g.MapPost("/devices/metadata",async(DeviceMetadataRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>{await s.UpdateDeviceMetadata(Actor.From(h.User),q,ct);return Results.NoContent();}).RequireAuthorization();
        g.MapDelete("/devices/{id:guid}",async(Guid id,HttpContext h,IdentityService s,PermissionService p,CancellationToken ct)=>{var a=Actor.From(h.User);await s.Revoke(a,id,ct,await p.Has(a,"devices.manage",ct));return Results.NoContent();}).RequireAuthorization();
        g.MapPut("/users/{id:guid}/enabled",async(Guid id,EnabledRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>{await s.Enable(Actor.From(h.User),id,q.Enabled,ct);return Results.NoContent();}).RequireAuthorization("users.manage");
        g.MapPost("/password",async(ChangePasswordRequest q,HttpContext h,IdentityService s,CancellationToken ct)=>{await s.ChangePassword(Actor.From(h.User),q,ct);await h.SignOutAsync("web");return Results.NoContent();}).RequireAuthorization();
        return routes;
    }
    private static void RefreshCookie(HttpContext h,LoginSession s)=>h.Response.Cookies.Append("__Host-GovTask-Refresh",s.RefreshToken!,new CookieOptions{Secure=true,HttpOnly=true,SameSite=SameSiteMode.Strict,Path="/",Expires=s.RefreshExpiresAt});
}
public sealed record EnabledRequest(bool Enabled);
public sealed record ChangePasswordRequest(string CurrentPassword,string NewPassword,string Totp);
