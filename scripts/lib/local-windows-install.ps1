# Internal transaction helper. Invoke through npm run desktop:install-local.
# Keep all backup/replace/rollback moves in this shell; never delete app trees.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidateSet('Check', 'Install')][string]$Action,
    [Parameter(Mandatory = $true)][string]$InstallDir,
    [Parameter(Mandatory = $true)][string]$WorkspaceRoot,
    [Parameter(Mandatory = $true)][int]$OwnerProcessId,
    [string]$ManifestPath,
    [string]$ManifestSha256
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($InstallDir).TrimEnd([IO.Path]::DirectorySeparatorChar)
$workspace = [IO.Path]::GetFullPath($WorkspaceRoot).TrimEnd([IO.Path]::DirectorySeparatorChar)
$prefix = $root + [IO.Path]::DirectorySeparatorChar
$utf8 = New-Object Text.UTF8Encoding($false)

function File-Sha256([string]$Value) {
    $stream = [IO.File]::OpenRead($Value)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($algorithm.ComputeHash($stream))).Replace('-', '').ToLowerInvariant() }
    finally { $algorithm.Dispose(); $stream.Dispose() }
}

function Assert-Physical([string]$Value, [switch]$AllowMissing) {
    $full = [IO.Path]::GetFullPath($Value)
    $base = [IO.Path]::GetPathRoot($full)
    $current = $base
    $parts = $full.Substring($base.Length).Split([char[]]@([IO.Path]::DirectorySeparatorChar), [StringSplitOptions]::RemoveEmptyEntries)
    foreach ($part in $parts) {
        $current = Join-Path $current $part
        try { $item = Get-Item -LiteralPath $current -Force -ErrorAction Stop }
        catch [System.Management.Automation.ItemNotFoundException] { if ($AllowMissing) { return }; throw }
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw ('Refusing linked path: ' + $current) }
        if ($current -ne $full -and -not $item.PSIsContainer) { throw ('Not a directory: ' + $current) }
    }
}
function In-Install([string]$Value) {
    $full = [IO.Path]::GetFullPath($Value)
    if (-not $full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw ('Unsafe installation path: ' + $full) }
    Assert-Physical $full -AllowMissing
    return $full
}
function Assert-Relative([string]$Value) {
    if ([string]::IsNullOrEmpty($Value) -or $Value.Contains([string][char]92) -or $Value.Contains(':')) { throw ('Invalid manifest path: ' + $Value) }
    foreach ($part in $Value.Split('/')) {
        if ($part -eq '' -or $part -eq '.' -or $part -eq '..' -or $part.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0) { throw ('Invalid manifest path: ' + $Value) }
    }
}
function Is-Private([string]$Name) {
    return $Name -match '^(data|core-plugin-data|auth\.json(?:\..*)?|\.env(?:\..*)?|(?:chatgpt|github-copilot|xai)-credentials\.json.*)$'
}
function Assert-NoWriters {
    $processes = @(Get-CimInstance Win32_Process -ErrorAction Stop)
    $excluded = [Collections.Generic.HashSet[int]]::new()
    $excluded.Add($PID) | Out-Null
    $cursor = $OwnerProcessId
    while ($cursor -gt 0 -and $excluded.Add($cursor)) {
        $parent = @($processes | Where-Object { [int]$_.ProcessId -eq $cursor })
        if ($parent.Count -ne 1) { break }
        $cursor = [int]$parent[0].ParentProcessId
    }
    $workspaceCommand = $workspace.Replace([char]92, [char]47)
    $busy = [Collections.Generic.List[string]]::new()
    foreach ($process in $processes) {
        if ($excluded.Contains([int]$process.ProcessId)) { continue }
        $executable = [string]$process.ExecutablePath
        $command = ([string]$process.CommandLine).Replace([char]92, [char]47)
        if (($executable -and $executable.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) -or ($process.Name -eq 'LearnInTree.exe' -and -not $executable)) {
            $busy.Add(([string]$process.ProcessId + ' ' + $process.Name + ' (application)'))
            continue
        }
        $inWorkspace = $command.IndexOf($workspaceCommand, [StringComparison]::OrdinalIgnoreCase) -ge 0
        $knownWriter = $command -match '(?i)(next/(dist/bin/next|dist/server/lib/start-server)|electron-builder|app-builder|rcedit|makensis|scripts/(build-server|build-core-plugins|build-plugin-authoring|clean-build|install-local-windows)\.mjs)'
        # npm does not expose its working directory in CIM. Be conservative for
        # ambiguous npm build/dev processes instead of guessing which repo owns them.
        $ambiguousNpmWriter = $command -match '(?i)npm(?:-cli)?(?:\.js)?.*\brun(?:-script)?\s+(build|dev|desktop:dist|plugins:build-core|plugins:build-authoring)(\s|$)'
        if (($inWorkspace -and $knownWriter) -or $ambiguousNpmWriter) { $busy.Add(([string]$process.ProcessId + ' ' + $process.Name + ' (build/dev)')) }
    }
    if ($busy.Count) { throw ('Close existing app/build/dev processes before updating: ' + ($busy -join ', ')) }
}

if ([IO.Path]::GetPathRoot($root).Length -ne 3 -or $root.Length -le 3) { throw 'Use an existing installation on a local Windows drive' }
Assert-Physical $root
Assert-Physical $workspace
if ($root -eq $workspace -or $root.StartsWith($workspace + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) -or $workspace.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Installation and workspace must not overlap' }
foreach ($base in @($env:APPDATA, $env:LOCALAPPDATA)) {
    if (-not $base) { continue }
    $profile = [IO.Path]::GetFullPath((Join-Path $base 'LearnHarness'))
    if ($root -eq $profile -or $root.StartsWith($profile + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) -or $profile.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Refusing user profile as installation directory' }
}
foreach ($relative in @('LearnInTree.exe', 'resources/app.asar', 'resources/server/standalone/server.js')) {
    $file = In-Install (Join-Path $root $relative)
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw ('Not an existing LearnInTree installation: ' + $file) }
}
foreach ($entry in Get-ChildItem -LiteralPath (Join-Path $root 'resources/server/standalone') -Force) {
    if (Is-Private $entry.Name) { throw ('Refusing misplaced user data in installed server: ' + $entry.Name) }
}
Assert-NoWriters
if ($Action -eq 'Check') { Write-Output 'Installation and process preflight passed.'; exit 0 }

if (-not $ManifestPath -or $ManifestSha256 -notmatch '^[0-9a-f]{64}$') { throw 'Missing manifest/hash' }
Assert-Physical $ManifestPath
if ((File-Sha256 $ManifestPath) -ne $ManifestSha256) { throw 'Manifest hash mismatch' }
$manifest = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.schemaVersion -ne 1 -or $manifest.runId -notmatch '^[0-9a-fTZ-]{20,80}$') { throw 'Invalid manifest version/run ID' }
if ([IO.Path]::GetFullPath($manifest.installDir) -ne $root -or [IO.Path]::GetFullPath($manifest.workspace).TrimEnd([IO.Path]::DirectorySeparatorChar) -ne $workspace -or [int]$manifest.processId -ne $OwnerProcessId) { throw 'Manifest owner/target mismatch' }
$expectedManifest = [IO.Path]::GetFullPath((Join-Path (Join-Path $workspace ('dist/local-install-' + $manifest.runId)) 'install-manifest.json'))
if ([IO.Path]::GetFullPath($ManifestPath) -ne $expectedManifest) { throw 'Manifest must belong to this workspace run' }
$stage = In-Install (Join-Path $root ('.update-staging-' + $manifest.runId))
$backup = In-Install (Join-Path $root ('.update-backups/' + $manifest.runId))
if ($stage -ne [IO.Path]::GetFullPath($manifest.stageDir) -or $backup -ne [IO.Path]::GetFullPath($manifest.backupDir)) { throw 'Manifest staging/backup mismatch' }
if (Test-Path -LiteralPath $backup) { throw 'Backup already exists' }
$lockFile = In-Install (Join-Path $root '.update-install.lock')
$lock = Get-Content -LiteralPath $lockFile -Raw -Encoding UTF8 | ConvertFrom-Json
if ($lock.runId -ne $manifest.runId -or [int]$lock.processId -ne $OwnerProcessId) { throw 'Installation lock owner mismatch' }

$topLevel = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($name in $manifest.topLevelEntries) {
    Assert-Relative $name
    if ($name.Contains('/') -or $name.StartsWith('.') -or (Is-Private $name) -or $name -match '^(uninstall.*|debug\.log|plugins)$' -or -not $topLevel.Add($name)) { throw ('Unsafe top-level entry: ' + $name) }
}
foreach ($required in @('LearnInTree.exe', 'resources', 'locales')) { if (-not $topLevel.Contains($required)) { throw ('Missing package entry: ' + $required) } }
$fileRecords = [Collections.Generic.Dictionary[string, object]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($record in $manifest.files) {
    Assert-Relative $record.path
    if (-not $topLevel.Contains($record.path.Split('/')[0]) -or $record.sha256 -notmatch '^[0-9a-f]{64}$' -or $record.size -lt 0 -or $record.size -ne [long]$record.size) { throw ('Invalid file record: ' + $record.path) }
    $fileRecords.Add($record.path, $record)
}
$directoryRecords = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($relative in $manifest.directories) {
    Assert-Relative $relative
    if (-not $topLevel.Contains($relative.Split('/')[0]) -or -not $directoryRecords.Add($relative) -or $fileRecords.ContainsKey($relative)) { throw ('Invalid directory record: ' + $relative) }
}
function Assert-Inventory([string]$BaseDirectory) {
    $seenFiles = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $seenDirectories = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $totals = [pscustomobject]@{ Files = 0; Bytes = [long]0 }
    function Visit([string]$Relative) {
        $full = In-Install (Join-Path $BaseDirectory $Relative)
        $item = Get-Item -LiteralPath $full -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw ('Installed/staged link: ' + $Relative) }
        if ($item.PSIsContainer) {
            if (-not $directoryRecords.Contains($Relative)) { throw ('Unexpected directory: ' + $Relative) }
            $seenDirectories.Add($Relative) | Out-Null
            foreach ($child in Get-ChildItem -LiteralPath $full -Force) { Visit ($Relative + '/' + $child.Name) }
        } else {
            if (-not $fileRecords.ContainsKey($Relative)) { throw ('Unexpected file: ' + $Relative) }
            $record = $fileRecords[$Relative]
            if ($item.Length -ne [long]$record.size -or (File-Sha256 $full) -ne $record.sha256) { throw ('File hash/size mismatch: ' + $Relative) }
            $seenFiles.Add($Relative) | Out-Null
            $totals.Files++
            $totals.Bytes += $item.Length
        }
    }
    foreach ($name in $manifest.topLevelEntries) { Visit $name }
    if ($seenFiles.Count -ne $fileRecords.Count -or $seenDirectories.Count -ne $directoryRecords.Count) { throw 'File/directory inventory count mismatch' }
    return $totals
}

Write-Output 'Verifying staging before replacing any installed program files...'
Assert-Inventory $stage | Out-Null
if (@(Get-ChildItem -LiteralPath $stage -Force).Count -ne $topLevel.Count) { throw 'Staging contains unexpected top-level entries' }
Assert-NoWriters
New-Item -ItemType Directory -Path $backup | Out-Null
Copy-Item -LiteralPath $ManifestPath -Destination (In-Install (Join-Path $backup 'install-manifest.json'))
$journal = In-Install (Join-Path $backup 'install-status.json')
$movedOld = [Collections.Generic.List[string]]::new()
$installedNew = [Collections.Generic.List[string]]::new()
$state = [ordered]@{
    schemaVersion = 1; runId = $manifest.runId; status = 'prepared'; version = $manifest.version; buildId = $manifest.buildId
    target = $root; backup = $backup; stage = $stage; startedAt = [DateTime]::UtcNow.ToString('o')
    movedOld = @(); installedNew = @(); pendingOperation = $null; verifiedFiles = 0; verifiedBytes = [long]0; externalLinks = 0
    updatedAt = $null; verifiedAt = $null; error = $null; rollbackErrors = @()
}
function Save-State {
    $state.movedOld = @($movedOld.ToArray())
    $state.installedNew = @($installedNew.ToArray())
    $state.updatedAt = [DateTime]::UtcNow.ToString('o')
    $temporary = In-Install ($journal + '.tmp')
    [IO.File]::WriteAllText($temporary, ($state | ConvertTo-Json -Depth 8), $utf8)
    Move-Item -LiteralPath $temporary -Destination $journal -Force
}

try {
    Save-State
    $state.status = 'backing-up'
    foreach ($name in $manifest.topLevelEntries) {
        $from = In-Install (Join-Path $root $name)
        $to = In-Install (Join-Path $backup $name)
        if (Test-Path -LiteralPath $from) {
            $state.pendingOperation = @{ kind = 'backup'; entry = $name }; Save-State
            Move-Item -LiteralPath $from -Destination $to
            $movedOld.Add($name)
            $state.pendingOperation = $null; Save-State
        }
    }
    $state.status = 'installing'
    foreach ($name in $manifest.topLevelEntries) {
        $from = In-Install (Join-Path $stage $name)
        $to = In-Install (Join-Path $root $name)
        $state.pendingOperation = @{ kind = 'install'; entry = $name }; Save-State
        Move-Item -LiteralPath $from -Destination $to
        $installedNew.Add($name)
        $state.pendingOperation = $null; Save-State
    }
    $state.status = 'verifying'; Save-State
    Write-Output 'Verifying all installed file hashes and checking for directory links...'
    $verified = Assert-Inventory $root
    $buildId = (Get-Content -LiteralPath (Join-Path $root 'resources/server/standalone/.next/BUILD_ID') -Raw -Encoding UTF8).Trim()
    if ($buildId -ne $manifest.buildId) { throw 'Installed BUILD_ID mismatch' }
    $state.status = 'installed'
    $state.verifiedFiles = $verified.Files
    $state.verifiedBytes = $verified.Bytes
    $state.verifiedAt = [DateTime]::UtcNow.ToString('o')
    Save-State
} catch {
    $originalError = $_
    $state.status = 'rolling-back'; $state.error = $originalError.Exception.Message
    $rollbackErrors = [Collections.Generic.List[string]]::new()
    try { Save-State } catch { $rollbackErrors.Add(('Journal write: ' + $_.Exception.Message)) }
    $failed = In-Install (Join-Path $backup 'failed-new')
    try { New-Item -ItemType Directory -Path $failed -Force | Out-Null } catch { $rollbackErrors.Add($_.Exception.Message) }
    for ($index = $installedNew.Count - 1; $index -ge 0; $index--) {
        $name = $installedNew[$index]
        try { Move-Item -LiteralPath (In-Install (Join-Path $root $name)) -Destination (In-Install (Join-Path $failed $name)) }
        catch { $rollbackErrors.Add(('Preserve failed new ' + $name + ': ' + $_.Exception.Message)) }
    }
    foreach ($name in $movedOld) {
        try {
            $to = In-Install (Join-Path $root $name)
            if (Test-Path -LiteralPath $to) { throw ('Destination still occupied: ' + $to) }
            Move-Item -LiteralPath (In-Install (Join-Path $backup $name)) -Destination $to
        } catch { $rollbackErrors.Add(('Restore old ' + $name + ': ' + $_.Exception.Message)) }
    }
    $state.pendingOperation = $null
    $state.rollbackErrors = @($rollbackErrors.ToArray())
    if ($rollbackErrors.Count) { $state.status = 'rollback-failed' } else { $state.status = 'rolled-back' }
    try { Save-State } catch { Write-Warning ('Could not persist rollback journal: ' + $_.Exception.Message) }
    if ($rollbackErrors.Count) { throw ('Update failed; manual recovery required. Backup: ' + $backup + '. Errors: ' + ($rollbackErrors -join '; ') + '. Original: ' + $originalError.Exception.Message) }
    throw ('Update failed; previous program was restored. Backup: ' + $backup + '. Original: ' + $originalError.Exception.Message)
}

# Noncritical housekeeping after a successfully verified transaction.
try {
    if (@(Get-ChildItem -LiteralPath $stage -Force).Count -eq 0) { Move-Item -LiteralPath (In-Install $stage) -Destination (In-Install (Join-Path $backup 'empty-staging')) }
} catch { Write-Warning ('Install succeeded; empty staging directory remains: ' + $stage) }
Write-Output ('Installed and verified ' + $state.verifiedFiles + ' files. Backup: ' + $backup)
exit 0
