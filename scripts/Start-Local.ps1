[CmdletBinding()]
param([int]$ApiPort = 5080, [int]$WebPort = 5173)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root 'artifacts\LocalLan\runtime'
New-Item -ItemType Directory -Force $runtime | Out-Null
$dotnet = if (Test-Path 'C:\Users\BIG\.dotnet\dotnet.exe') { 'C:\Users\BIG\.dotnet\dotnet.exe' } else { 'dotnet' }
$jwtPath = Join-Path $runtime 'jwt.key'; if (-not (Test-Path $jwtPath)) { throw 'Run Setup-Local.ps1 first to create the local JWT key.' }; $jwtKey = (Get-Content $jwtPath -Raw).Trim()
$apiCommand = "set ASPNETCORE_ENVIRONMENT=Development&& set Jwt__Key=$jwtKey&& set ASPNETCORE_URLS=http://127.0.0.1:$ApiPort&& `"$dotnet`" run --project `"$root\src\Server\TaskManagement.Api\TaskManagement.Api.csproj`" --no-launch-profile"
$api = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', $apiCommand -WorkingDirectory $root -PassThru -RedirectStandardOutput (Join-Path $runtime 'api.out.log') -RedirectStandardError (Join-Path $runtime 'api.err.log')
$web = Start-Process -FilePath 'npm.cmd' -ArgumentList "run dev -- --host 127.0.0.1 --port $WebPort" -WorkingDirectory (Join-Path $root 'src\Web') -PassThru -RedirectStandardOutput (Join-Path $runtime 'web.out.log') -RedirectStandardError (Join-Path $runtime 'web.err.log')
Set-Content (Join-Path $runtime 'pids.json') (ConvertTo-Json @{ Api = $api.Id; Web = $web.Id; StartedAt = [DateTimeOffset]::UtcNow }) -Encoding UTF8
Write-Host "API: http://127.0.0.1:$ApiPort/api/v1/health"
Write-Host "Web: http://127.0.0.1:$WebPort"
Write-Host "Loopback development session only; no LAN binding and no HTTPS." -ForegroundColor Yellow
