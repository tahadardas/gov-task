#Requires -Version 5.1
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

function Resolve-AndroidSdk {
    $configured = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
    if ($configured) {
        if (-not (Test-Path -LiteralPath (Join-Path $configured 'build-tools') -PathType Container)) { throw 'Configured Android SDK is unavailable.' }
        return [IO.Path]::GetFullPath($configured)
    }
    $paths = @()
    if ($env:LOCALAPPDATA) { $paths += Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
    if ($HOME) { $paths += Join-Path $HOME 'Library/Android/sdk'; $paths += Join-Path $HOME 'Android/Sdk' }
    foreach ($path in $paths) {
        if ((Test-Path -LiteralPath (Join-Path $path 'build-tools') -PathType Container) -and (Test-Path -LiteralPath (Join-Path $path 'platforms') -PathType Container)) { return [IO.Path]::GetFullPath($path) }
    }
    throw 'Android SDK unavailable; provision it and set ANDROID_HOME.'
}

function Resolve-Tool([string]$Name) {
    $command = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { return $command.Source }
    $candidates = @()
    $binary = if ($env:OS -eq 'Windows_NT') { "$Name.exe" } else { $Name }
    if ($Name -in @('cargo','rustup','wasm-bindgen') -and $env:CARGO_HOME) { $candidates += Join-Path $env:CARGO_HOME "bin/$binary" }
    if ($Name -eq 'wasm-bindgen' -and $env:WASM_BINDGEN_BIN) { $candidates += Join-Path $env:WASM_BINDGEN_BIN $binary }
    if ($Name -eq 'dotnet' -and $env:DOTNET_ROOT) { $candidates += Join-Path $env:DOTNET_ROOT $binary }
    if ($Name -eq 'apksigner') {
        $sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
        if (-not $sdk) {
            $standardSdkPaths = @()
            if ($env:LOCALAPPDATA) { $standardSdkPaths += Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
            if ($HOME) { $standardSdkPaths += Join-Path $HOME 'Library/Android/sdk'; $standardSdkPaths += Join-Path $HOME 'Android/Sdk' }
            foreach ($path in $standardSdkPaths) { if (Test-Path -LiteralPath (Join-Path $path 'build-tools') -PathType Container) { $sdk = $path; break } }
        }
        if ($sdk -and (Test-Path -LiteralPath (Join-Path $sdk 'build-tools'))) {
            Get-ChildItem -LiteralPath (Join-Path $sdk 'build-tools') -Directory | Where-Object { $_.Name -match '^\d+(\.\d+)+$' } | Sort-Object { [version]$_.Name } -Descending | ForEach-Object {
                $file = if ($env:OS -eq 'Windows_NT') { 'apksigner.bat' } else { 'apksigner' }
                $candidates += Join-Path $_.FullName $file
            }
        }
    }
    if ($Name -match '^pg_|^psql$') {
        if ($env:PG_BIN) { $candidates += Join-Path $env:PG_BIN $binary }
        if ($env:ProgramFiles) {
            $base = Join-Path $env:ProgramFiles 'PostgreSQL'
            if (Test-Path $base) {
                Get-ChildItem $base -Directory | Sort-Object Name -Descending | ForEach-Object { $candidates += Join-Path $_.FullName "bin\$Name.exe" }
            }
        }
    }
    # macOS keg-only tools: ask Homebrew for its actual prefix instead of fixing user/install paths.
    $brew = Get-Command brew -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($brew -and ($Name -match '^pg_|^psql$' -or $Name -eq 'dotnet')) {
        $formula = if ($Name -eq 'dotnet') { 'dotnet@10' } else { 'postgresql@18' }
        $prefix = & $brew.Source --prefix $formula 2>$null
        if ($LASTEXITCODE -eq 0 -and $prefix) { $candidates += Join-Path ([string]$prefix) "bin/$binary" }
    }
    foreach ($candidate in $candidates) { if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate } }
    throw "BLOCKED: $Name unavailable. Install a trusted binary on PATH (PostgreSQL also accepts PG_BIN; dotnet accepts DOTNET_ROOT)."
}

function Assert-OutsideRepository([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    $root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot)).TrimEnd('\', '/')
    if ($full.Equals($root, [StringComparison]::OrdinalIgnoreCase) -or $full.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Secrets, backups and recovery staging must be outside the repository.'
    }
    # Reject existing symlink/junction ancestors as well as the final path.
    $cursor = $full
    while ($cursor) {
        if (Test-Path -LiteralPath $cursor) {
            if ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Reparse point refused: $cursor" }
        }
        $parent = Split-Path -Parent $cursor
        if ($parent -eq $cursor) { break }
        $cursor = $parent
    }
    return $full
}

function Assert-HttpsOrigin([string]$Origin) {
    $uri = $null
    if (-not [Uri]::TryCreate($Origin, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -ne 'https' -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -ne '/') {
        throw 'Origin must be exactly one HTTPS origin, without credentials, path, query or fragment.'
    }
    return $uri.GetLeftPart([UriPartial]::Authority)
}

function Assert-PgService([string]$Service) {
    if ($Service -notmatch '^[A-Za-z0-9_-]+$') { throw 'Invalid PostgreSQL service name.' }
    if (-not $env:PGSERVICEFILE -or -not (Test-Path -LiteralPath $env:PGSERVICEFILE -PathType Leaf)) { throw 'Set PGSERVICEFILE to an external, access-restricted PostgreSQL service file.' }
    Assert-OutsideRepository $env:PGSERVICEFILE | Out-Null
    if ($env:PGPASSWORD) { throw 'Use an external PGPASSFILE or certificate authentication, not PGPASSWORD.' }
    if ($env:PGPASSFILE) { Assert-OutsideRepository $env:PGPASSFILE | Out-Null }
    return "service=$Service"
}

function Invoke-PgSql([string]$Connection, [string]$Sql) {
    $psql = Resolve-Tool 'psql'
    $result = & $psql -X -w -d $Connection -v ON_ERROR_STOP=1 -tAc $Sql
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL operation failed; no errors are ignored.' }
    return ($result -join "`n").Trim()
}

function Get-MigrationFiles {
    $root = Split-Path -Parent $PSScriptRoot
    $directory = Join-Path $root 'src\Server\TaskManagement.Api\Database\Migrations'
    $files = @(Get-ChildItem -LiteralPath $directory -Filter '*.sql' -File | Where-Object { $_.Name -match '^\d{3}_[A-Za-z0-9_]+\.sql$' } | Sort-Object Name)
    if ($files.Count -eq 0) { throw 'No numbered SQL migrations found.' }
    $expected = 1
    foreach ($file in $files) {
        if ([int]$file.Name.Substring(0,3) -ne $expected) { throw 'Migration numbers must be unique, contiguous and start at 001.' }
        $expected++
    }
    return $files
}

function Invoke-CheckedTool([string]$Tool, [string[]]$Arguments, [switch]$CaptureOutput, [AllowEmptyString()][string]$InputText) {
    # No password values are accepted as arguments by callers. Mask all tool diagnostics.
    # PowerShell invokes trusted .bat/.cmd tools on Windows without a hand-built cmd string.
    if ($env:OS -eq 'Windows_NT' -and [IO.Path]::GetExtension($Tool) -in @('.bat','.cmd')) {
        foreach ($value in (@($Tool)+$Arguments)) { if ($value -match '[&|<>^!%"]') { throw 'Unsafe shell metacharacter in Windows wrapper path/argument; use an owner-provisioned safe path. Password values must stay in environment/stdin.' } }
    }
    $preference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        if ($PSBoundParameters.ContainsKey('InputText')) { $output = $InputText | & $Tool @Arguments 2>&1 }
        else { $output = & $Tool @Arguments 2>&1 }
        $code = $LASTEXITCODE
    }
    finally { $ErrorActionPreference = $preference }
    if ($code -ne 0) { throw "External tool failed (exit=$code); diagnostics withheld to protect key/connection details." }
    if ($CaptureOutput) { return ($output -join "`n") }
}

function Assert-PasswordEnvironment([string]$Name) {
    if ($Name -notmatch '^[A-Za-z_][A-Za-z0-9_]*$' -or [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($Name,'Process'))) { throw 'Supply a valid existing password environment variable NAME, never its value as an argument.' }
    return "env:$Name"
}

function Protect-PrivateDirectory([string]$Directory) {
    if ($env:OS -eq 'Windows_NT') {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $acl = New-Object Security.AccessControl.DirectorySecurity
        $acl.SetOwner($identity)
        $acl.SetAccessRuleProtection($true,$false)
        $rule = New-Object Security.AccessControl.FileSystemAccessRule($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
        $acl.AddAccessRule($rule)
        Set-Acl -LiteralPath $Directory -AclObject $acl
    } else { Invoke-CheckedTool (Resolve-Tool 'chmod') @('700',$Directory) }
}

function Assert-ReleaseName([string]$Name) {
    if (-not $Name -or $Name.Length -gt 500 -or $Name -match '[\\:]' -or [IO.Path]::IsPathRooted($Name)) { throw 'Unsafe release relative filename.' }
    foreach ($part in ($Name -split '/')) {
        if ($part -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$' -or $part.EndsWith('.') -or $part -match '^(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)') { throw 'Traversal, ambiguous or unsupported release filename.' }
    }
}

function Get-ReleaseInventory([string]$Directory) {
    $root = [IO.Path]::GetFullPath($Directory).TrimEnd('\','/')
    if (-not (Test-Path -LiteralPath $root -PathType Container)) { throw 'Package directory missing.' }
    # Package may be under artifacts, but no symlink/junction ancestors are allowed.
    $cursor=$root
    while ($cursor) {
        if ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Symlink/junction package path refused.' }
        $parent=Split-Path -Parent $cursor; if ($parent -eq $cursor) { break }; $cursor=$parent
    }
    $pending = New-Object 'System.Collections.Generic.Stack[string]'; $pending.Push($root)
    $files = New-Object 'System.Collections.Generic.List[object]'
    while ($pending.Count -gt 0) {
        foreach ($item in Get-ChildItem -LiteralPath $pending.Pop() -Force) {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Release symlink/junction refused.' }
            if ($item.Name -in @('.git','runtime','secrets') -or $item.Name -eq '.build.lock') { throw 'Source control/runtime/secrets or an active build cannot be released.' }
            if ($item.PSIsContainer) { $pending.Push($item.FullName); continue }
            $relative=$item.FullName.Substring($root.Length+1).Replace('\','/')
            Assert-ReleaseName $relative
            if ($item.Extension -in @('.pfx','.p12','.pem','.key','.jks','.keystore','.age','.dump','.dpapi') -or $item.Name -match '(^|\.)env($|\.)|pgpass|pg_service|jwt\.key') { throw 'Secret/backup-like file refused in release package.' }
            $files.Add(@{ File=$relative; Sha256=(Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant(); Length=$item.Length })
        }
    }
    if ($files.Count -eq 0 -or $files.Count -gt 10000) { throw 'Release package is empty or exceeds reviewed inventory bounds.' }
    return @($files.ToArray() | Sort-Object { $_.File })
}

function Assert-KeyOutsidePackage([string]$Path,[string]$PackageDirectory) {
    $full=Assert-OutsideRepository $Path
    $package=[IO.Path]::GetFullPath($PackageDirectory).TrimEnd('\','/')
    if ($full.Equals($package,[StringComparison]::OrdinalIgnoreCase) -or $full.StartsWith($package+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Signing/verification key must come from outside the package, not the package itself.' }
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { throw 'Externally provided key file missing.' }
    return $full
}

function ConvertTo-ProcessArgument([string]$Value) {
    # Windows CommandLineToArgvW quoting. Works with ProcessStartInfo on PS 5.1.
    return '"' + ([regex]::Replace([regex]::Replace($Value, '(\\*)"', '$1$1\"'), '(\\+)$', '$1$1')) + '"'
}

function Start-BinaryProcess([string]$Tool, [string[]]$Arguments, [bool]$InputPipe, [bool]$OutputPipe) {
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = $Tool
    $info.Arguments = ($Arguments | ForEach-Object { ConvertTo-ProcessArgument $_ }) -join ' '
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $InputPipe
    $info.RedirectStandardOutput = $OutputPipe
    $info.RedirectStandardError = $true
    $process = New-Object Diagnostics.Process
    $process.StartInfo = $info
    if (-not $process.Start()) { throw "Cannot start $Tool" }
    return $process
}

function Invoke-BinaryPipe([string]$SourceTool, [string[]]$SourceArguments, [string]$SinkTool, [string[]]$SinkArguments) {
    $source = $null; $sink = $null
    try {
        $source = Start-BinaryProcess $SourceTool $SourceArguments $false $true
        $sourceError = $source.StandardError.ReadToEndAsync()
        $sink = Start-BinaryProcess $SinkTool $SinkArguments $true $false
        $sinkError = $sink.StandardError.ReadToEndAsync()
        # Never use PowerShell's text pipeline for a binary PostgreSQL archive.
        $source.StandardOutput.BaseStream.CopyTo($sink.StandardInput.BaseStream)
        $sink.StandardInput.Close()
        $source.WaitForExit(); $sink.WaitForExit()
        $sourceMessage = $sourceError.GetAwaiter().GetResult()
        $sinkMessage = $sinkError.GetAwaiter().GetResult()
        if ($source.ExitCode -ne 0 -or $sink.ExitCode -ne 0) {
            # Do not forward tool diagnostics that may include connection details.
            throw "Binary transfer failed (source=$($source.ExitCode), sink=$($sink.ExitCode)); inspect restricted tool diagnostics separately."
        }
    } finally {
        foreach ($process in @($source, $sink)) {
            if ($process) { if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit() }; $process.Dispose() }
        }
    }
}
