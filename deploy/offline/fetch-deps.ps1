<#
.SYNOPSIS
  Download the pinned third-party files for the Skillsense offline install (k3s, airgap images,
  install.sh, helm, SELinux RPMs) into a local cache, checking every SHA-256.

.DESCRIPTION
  Runs on a Windows PC WITH internet. The EC2 and the plant LAN have none.
  Every file, version and hash comes from deploy\offline\deps.lock (one source of truth, also read by
  make-bundle.sh in CI). A file already in the cache with the right hash is not downloaded again.
  A hash mismatch deletes the bad file and stops the script.

  Cache layout (mirrors the "deps" folder inside a bundle):
    <CacheDir>\k3s\<arch>\k3s
    <CacheDir>\k3s\<arch>\k3s-airgap-images-<arch>.tar.zst
    <CacheDir>\k3s\install.sh
    <CacheDir>\helm\<arch>\helm-<ver>-linux-<arch>.tar.gz
    <CacheDir>\rpms\el10\*.rpm
    <CacheDir>\SHA256SUMS          (sha256sum -c format, forward slashes)
    <CacheDir>\deps.lock           (copy of the lock used)

  Size: about 750 MB for both architectures.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File D:\Skillsense\skillsense\deploy\offline\fetch-deps.ps1
.EXAMPLE
  .\fetch-deps.ps1 -Arch arm64          # EC2 only
#>
[CmdletBinding()]
param(
    [string]   $CacheDir = 'D:\Skillsense\offline-cache',
    [ValidateSet('arm64', 'amd64')]
    [string[]] $Arch = @('arm64', 'amd64'),
    [string]   $LockFile = (Join-Path $PSScriptRoot 'deps.lock'),
    # Re-download even when the cached file already has the right hash.
    [switch]   $Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is very slow with the progress bar on
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Read-DepsLock([string] $Path) {
    if (-not (Test-Path -LiteralPath $Path)) { throw "Lock file not found: $Path" }
    $rows = @()
    $n = 0
    foreach ($line in Get-Content -LiteralPath $Path) {
        $n++
        $t = $line.Trim()
        if ($t -eq '' -or $t.StartsWith('#')) { continue }
        $f = $t -split '\s+'
        if ($f.Count -ne 4) { throw "${Path}:${n}: expected 4 fields (arch sha256 dest url), got $($f.Count)" }
        if ($f[0] -notin @('arm64', 'amd64', 'noarch')) { throw "${Path}:${n}: bad arch '$($f[0])'" }
        if ($f[1] -notmatch '^[0-9a-f]{64}$') { throw "${Path}:${n}: bad sha256 '$($f[1])'" }
        if ($f[2] -match '(^/|\.\.|\\)') { throw "${Path}:${n}: dest must be a relative forward-slash path: '$($f[2])'" }
        if ($f[3] -notmatch '^https://') { throw "${Path}:${n}: url must be https" }
        $rows += [pscustomobject]@{ Arch = $f[0]; Sha256 = $f[1]; Dest = $f[2]; Url = $f[3] }
    }
    return $rows
}

function Get-Sha256([string] $Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Save-Url([string] $Url, [string] $OutFile) {
    $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($curl) {
        # curl streams to disk and retries; the Windows 10+ build is in System32.
        & $curl.Source --fail --location --silent --show-error --retry 3 --retry-delay 5 --output $OutFile $Url
        if ($LASTEXITCODE -ne 0) { throw "curl failed ($LASTEXITCODE) for $Url" }
    }
    else {
        Invoke-WebRequest -Uri $Url -OutFile $OutFile -UseBasicParsing
    }
}

$rows = Read-DepsLock $LockFile | Where-Object { $_.Arch -eq 'noarch' -or $Arch -contains $_.Arch }
New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null
Write-Host "Cache: $CacheDir   Arch: $($Arch -join ', ')   Files: $(@($rows).Count)"

$failed = @()
foreach ($r in $rows) {
    $target = Join-Path $CacheDir ($r.Dest -replace '/', '\')
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null

    if ((Test-Path -LiteralPath $target) -and -not $Force) {
        if ((Get-Sha256 $target) -eq $r.Sha256) { Write-Host "  ok (cached)  $($r.Dest)"; continue }
        Write-Warning "Cached file has the wrong hash, downloading again: $($r.Dest)"
    }

    $part = "$target.part"
    if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part -Force }
    Write-Host "  download     $($r.Dest)"
    try {
        Save-Url $r.Url $part
        $got = Get-Sha256 $part
        if ($got -ne $r.Sha256) {
            Remove-Item -LiteralPath $part -Force
            throw "SHA-256 mismatch for $($r.Dest): expected $($r.Sha256), got $got"
        }
        Move-Item -LiteralPath $part -Destination $target -Force
        Write-Host "  ok (verified) $($r.Dest)"
    }
    catch {
        Write-Warning $_.Exception.Message
        $failed += $r.Dest
    }
}

if ($failed.Count -gt 0) {
    throw "Failed: $($failed -join ', '). Nothing in the cache was replaced by an unverified file."
}

# Manifest for `sha256sum -c` on Linux: LF line endings, no BOM, forward slashes, two spaces.
$lines = foreach ($r in $rows) { "$($r.Sha256)  $($r.Dest)" }
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $CacheDir 'SHA256SUMS'), (($lines -join "`n") + "`n"), $utf8NoBom)
Copy-Item -LiteralPath $LockFile -Destination (Join-Path $CacheDir 'deps.lock') -Force

Write-Host "Done. All $(@($rows).Count) files verified. Manifest: $(Join-Path $CacheDir 'SHA256SUMS')"
