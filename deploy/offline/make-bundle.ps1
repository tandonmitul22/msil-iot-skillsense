<#
.SYNOPSIS
  Build the Skillsense offline bundle on a Windows PC (local twin of make-bundle.sh).

.DESCRIPTION
  Packs image tars + chart + values + pinned deps + bootstrap scripts + runbooks + SHA256SUMS into
    <OutDir>\skillsense-bundle-<Version>-<Arch>.tar.gz   and   .tar.gz.sha256
  The layout is the same as make-bundle.sh (CI). See that script's header.

  This script never builds or pulls images (no Docker on this PC): pass -ImagesDir with *.tar files
  that were saved for the target arch (for example the CI release artifact).
  Deps come from the cache made by fetch-deps.ps1 and are re-checked against deps.lock.
  Uses the tar.exe that ships with Windows 10+ (bsdtar). Uses helm.exe to package a chart folder
  when it is on PATH; otherwise it packs the folder with tar (no .helmignore, no dependency build).

.EXAMPLE
  .\make-bundle.ps1 -Version 0.1.0 -Arch arm64 -ImagesDir D:\Skillsense\out\images\arm64
.EXAMPLE
  .\make-bundle.ps1 -Version 0.1.0 -Arch amd64 -ImagesDir D:\img\amd64 -NoK3s -Chart D:\dl\skillsense-0.1.0.tgz
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [ValidatePattern('^[0-9A-Za-z][0-9A-Za-z._+-]*$')] [string] $Version,
    [Parameter(Mandatory)] [ValidateSet('arm64', 'amd64')] [string] $Arch,
    [Parameter(Mandatory)] [string] $ImagesDir,
    [string] $Chart = (Join-Path $PSScriptRoot '..\helm\skillsense'),
    [string] $ValuesDir = (Join-Path $PSScriptRoot '..'),
    [string] $DepsDir = 'D:\Skillsense\offline-cache',
    [string] $OutDir = (Join-Path $PSScriptRoot '..\..\out'),
    [string] $LockFile = (Join-Path $PSScriptRoot 'deps.lock'),
    # Leave out the k3s binary and airgap images (LAN bundle).
    [switch] $NoK3s,
    # Optional folder with microk8s_*.snap/.assert, core20_*, snapd_*, microk8s-images.tar.
    [string] $Microk8sDir = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Write-LfFile([string] $Path, [string[]] $Lines) {
    [IO.File]::WriteAllText($Path, (($Lines -join "`n") + "`n"), $utf8NoBom)
}
function Get-Sha256([string] $Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }
function Copy-Into([string] $Src, [string] $DestDir) {
    New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
    Copy-Item -LiteralPath $Src -Destination $DestDir -Force
}
# Windows PowerShell 5.1 turns any stderr line of a native tool into a terminating error under
# ErrorActionPreference=Stop. Run native tools with Continue and judge them by $LASTEXITCODE.
function Invoke-Native([scriptblock] $Block) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { & $Block } finally { $ErrorActionPreference = $prev }
}

$tar = (Get-Command tar.exe -ErrorAction SilentlyContinue)
if (-not $tar) { throw 'tar.exe not found (ships with Windows 10 1803+).' }

$Name = "skillsense-bundle-$Version-$Arch"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutDir = (Resolve-Path $OutDir).Path
$Stage = Join-Path $OutDir $Name
if (Test-Path -LiteralPath $Stage) {
    if ((Split-Path -Leaf $Stage) -notlike 'skillsense-bundle-*') { throw "Refusing to clear $Stage" }
    Remove-Item -LiteralPath $Stage -Recurse -Force
}
foreach ($d in 'images', 'chart', 'values', 'deps', 'bootstrap', 'runbooks') {
    New-Item -ItemType Directory -Force -Path (Join-Path $Stage $d) | Out-Null
}

# 1. images
$tars = @(Get-ChildItem -LiteralPath $ImagesDir -Filter '*.tar' -File)
if ($tars.Count -eq 0) { throw "No *.tar in $ImagesDir" }
foreach ($t in $tars) { Write-Host "image  $($t.Name)"; Copy-Into $t.FullName (Join-Path $Stage 'images') }
Write-Warning "Images are not checked against the chart here (no helm template on Windows). make-bundle.sh does that in CI."

# 2. chart
if (Test-Path -LiteralPath $Chart -PathType Leaf) {
    if ($Chart -notlike '*.tgz') { throw "Chart file must be a .tgz: $Chart" }
    Copy-Into (Resolve-Path $Chart).Path (Join-Path $Stage 'chart')
}
elseif (Test-Path -LiteralPath (Join-Path $Chart 'Chart.yaml')) {
    $helm = Get-Command helm.exe -ErrorAction SilentlyContinue
    if ($helm) {
        Invoke-Native { & $helm.Source package $Chart -d (Join-Path $Stage 'chart') | Out-Null }
        if ($LASTEXITCODE -ne 0) { throw 'helm package failed' }
    }
    else {
        $meta = Get-Content -LiteralPath (Join-Path $Chart 'Chart.yaml')
        $cn = (($meta | Select-String -Pattern '^name:\s*(\S+)' | Select-Object -First 1).Matches[0].Groups[1].Value).Trim('"''')
        $cv = (($meta | Select-String -Pattern '^version:\s*(\S+)' | Select-Object -First 1).Matches[0].Groups[1].Value).Trim('"''')
        Write-Warning "helm.exe not found: packing $Chart with tar (no .helmignore, no dependency build)."
        $chartFull = (Resolve-Path $Chart).Path
        if ((Split-Path -Leaf $chartFull) -ne $cn) { throw "Chart folder name must equal Chart.yaml name '$cn' for a tar-packed chart" }
        Invoke-Native { & $tar.Source -czf (Join-Path $Stage "chart\$cn-$cv.tgz") -C (Split-Path -Parent $chartFull) (Split-Path -Leaf $chartFull) }
        if ($LASTEXITCODE -ne 0) { throw 'tar of chart failed' }
    }
}
else { throw "Chart not found: $Chart" }
Write-Host "chart  $((Get-ChildItem (Join-Path $Stage 'chart')).Name)"

# 3. values
$vf = @(Get-ChildItem -LiteralPath $ValuesDir -Filter 'values-*.yaml' -File)
if ($vf.Count -eq 0) { throw "No values-*.yaml in $ValuesDir" }
foreach ($f in $vf) { Copy-Into $f.FullName (Join-Path $Stage 'values') }
Write-Host "values $($vf.Name -join ' ')"

# 4. pinned deps, re-verified against deps.lock
foreach ($line in Get-Content -LiteralPath $LockFile) {
    $t = $line.Trim()
    if ($t -eq '' -or $t.StartsWith('#')) { continue }
    $a, $sha, $dest, $url = $t -split '\s+'
    if ($a -ne 'noarch' -and $a -ne $Arch) { continue }
    if ($NoK3s -and $dest -like 'k3s/*') { continue }
    $src = Join-Path $DepsDir ($dest -replace '/', '\')
    if (-not (Test-Path -LiteralPath $src)) { throw "Missing dep $dest in $DepsDir. Run fetch-deps.ps1 first." }
    $got = Get-Sha256 $src
    if ($got -ne $sha) { throw "SHA-256 mismatch for ${dest}: expected $sha, got $got" }
    Copy-Into $src (Join-Path $Stage ('deps\' + (Split-Path -Parent ($dest -replace '/', '\'))))
    Write-Host "dep ok $dest"
}
Copy-Item -LiteralPath $LockFile -Destination (Join-Path $Stage 'deps\deps.lock')
if ($Microk8sDir) {
    Get-ChildItem -LiteralPath $Microk8sDir -File | ForEach-Object { Copy-Into $_.FullName (Join-Path $Stage 'deps\microk8s') }
}

# 5. bootstrap scripts with LF endings (a Windows checkout may have CRLF) + runbooks
foreach ($s in Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'deploy\bootstrap') -Filter '*.sh' -File) {
    $text = [IO.File]::ReadAllText($s.FullName) -replace "`r", ''
    [IO.File]::WriteAllText((Join-Path $Stage "bootstrap\$($s.Name)"), $text, $utf8NoBom)
}
$rb = Join-Path $RepoRoot 'docs\runbooks'
if (Test-Path -LiteralPath $rb) { Get-ChildItem -LiteralPath $rb -Filter '*.md' -File | ForEach-Object { Copy-Into $_.FullName (Join-Path $Stage 'runbooks') } }

# 6. VERSION
$lock = Get-Content -LiteralPath $LockFile -Raw
$k3sVer = if ($NoK3s) { 'none' } elseif ($lock -match 'k3s/releases/download/(v[^/]+)/') { $Matches[1] -replace '%2B', '+' } else { 'unknown' }
$helmVer = if ($lock -match 'helm-(v[0-9.]+)-linux') { $Matches[1] } else { 'unknown' }
$gitSha = 'unknown'
$git = Get-Command git.exe -ErrorAction SilentlyContinue
if ($git) { $s = Invoke-Native { & $git.Source -C $RepoRoot rev-parse --short=12 HEAD 2>$null }; if ($LASTEXITCODE -eq 0 -and $s) { $gitSha = "$s".Trim() } }
Write-LfFile (Join-Path $Stage 'VERSION') @(
    "version=$Version", "arch=$Arch", "git_sha=$gitSha", "k3s=$k3sVer", "helm=$helmVer",
    "microk8s=$(if ($Microk8sDir) { '1.30/stable' } else { 'none' })",
    "created_utc=$((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))"
)

# 7. SHA256SUMS (sha256sum -c format, sorted by path, forward slashes)
$prefix = $Stage.TrimEnd('\') + '\'
$sums = Get-ChildItem -LiteralPath $Stage -Recurse -File |
    Where-Object { $_.Name -ne 'SHA256SUMS' } |
    ForEach-Object { [pscustomobject]@{ Rel = $_.FullName.Substring($prefix.Length).Replace('\', '/'); Full = $_.FullName } } |
    Sort-Object -Property Rel -CaseSensitive |
    ForEach-Object { "$(Get-Sha256 $_.Full)  $($_.Rel)" }
Write-LfFile (Join-Path $Stage 'SHA256SUMS') $sums

# 8. tar.gz + outer checksum
$tgz = Join-Path $OutDir "$Name.tar.gz"
if (Test-Path -LiteralPath $tgz) { Remove-Item -LiteralPath $tgz -Force }
Invoke-Native { & $tar.Source --uid 0 --gid 0 -czf $tgz -C $OutDir $Name }
if ($LASTEXITCODE -ne 0) { throw 'tar of bundle failed' }
Write-LfFile "$tgz.sha256" @("$(Get-Sha256 $tgz)  $Name.tar.gz")
Remove-Item -LiteralPath $Stage -Recurse -Force

Write-Host "Done: $tgz ($([math]::Round((Get-Item $tgz).Length / 1MB)) MB)"
Write-Host "      $tgz.sha256"
