<#
.SYNOPSIS
  Copy a Skillsense offline bundle to the dev EC2 through the EC2 Instance Connect Endpoint tunnel.

.DESCRIPTION
  1. Checks the local .tar.gz against its .sha256 (makes the .sha256 if it is missing).
  2. Skips the upload when /opt/skillsense/bundles already holds the same file (same SHA-256).
  3. scp's the bundle + .sha256 into ~ec2-user/skillsense-upload/ (not /tmp: it may be RAM-backed).
  4. On the EC2: sha256sum -c, then sudo moves both files into /opt/skillsense/bundles/
     (owner root, mode 0644, SELinux label restored).
  It never runs the installer. Next step: docs\runbooks\first-install.md or upgrade.md.

  Needs on this PC: AWS CLI v2 with profile 'skillsense' signed in, OpenSSH client (ssh.exe, scp.exe),
  and the key file. The EICE tunnel lasts at most 1 hour; a ~500 MB bundle normally takes minutes.

.EXAMPLE
  .\push-to-ec2.ps1 -Bundle D:\Skillsense\skillsense\out\skillsense-bundle-0.1.0-arm64.tar.gz
.EXAMPLE
  .\push-to-ec2.ps1 -Bundle ...\skillsense-bundle-0.1.0-arm64.tar.gz -DryRun
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $Bundle,
    [ValidatePattern('^i-[0-9a-f]{8,17}$')] [string] $InstanceId = 'i-0e894e7f7cc81f8c1',
    [string] $AwsProfile = 'skillsense',
    [string] $Region = 'ap-south-1',
    [string] $KeyPath = 'D:\keys\msil-iot-sandbox.pem',
    [ValidatePattern('^[a-z_][a-z0-9_-]*$')] [string] $User = 'ec2-user',
    [ValidatePattern('^/[A-Za-z0-9/._-]+$')] [string] $RemoteDir = '/opt/skillsense/bundles',
    # Print the ssh/scp commands instead of running them.
    [switch] $DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

foreach ($tool in 'aws', 'ssh', 'scp') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        $msg = "$tool not found on PATH. See docs\runbooks\connect-ec2.md."
        if ($DryRun) { Write-Warning $msg } else { throw $msg }
    }
}
if (-not (Test-Path -LiteralPath $KeyPath)) { throw "Key file not found: $KeyPath" }
if (-not (Test-Path -LiteralPath $Bundle -PathType Leaf)) { throw "Bundle not found: $Bundle" }

$BundlePath = (Resolve-Path -LiteralPath $Bundle).Path
$Name = Split-Path -Leaf $BundlePath
if ($Name -notmatch '^skillsense-bundle-[0-9A-Za-z][0-9A-Za-z._+-]*-(arm64|amd64)\.tar\.gz$') {
    throw "Unexpected bundle file name: $Name"
}
if ($Matches[1] -ne 'arm64') { Write-Warning "The dev EC2 is ARM64 (t4g). This bundle is $($Matches[1])." }

# Local integrity check
$shaPath = "$BundlePath.sha256"
$localSha = (Get-FileHash -LiteralPath $BundlePath -Algorithm SHA256).Hash.ToLowerInvariant()
if (Test-Path -LiteralPath $shaPath) {
    $want = ((Get-Content -LiteralPath $shaPath -TotalCount 1) -split '\s+')[0].ToLowerInvariant()
    if ($want -ne $localSha) { throw "Local bundle does not match $shaPath (expected $want, got $localSha)" }
}
else {
    [IO.File]::WriteAllText($shaPath, "$localSha  $Name`n", (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "Wrote $shaPath"
}
Write-Host "Bundle $Name  sha256 $localSha  $([math]::Round((Get-Item $BundlePath).Length / 1MB)) MB"

$target = "$User@$InstanceId"
$sshOpts = @(
    '-i', $KeyPath,
    '-o', "ProxyCommand=aws ec2-instance-connect open-tunnel --instance-id $InstanceId --profile $AwsProfile --region $Region",
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=6'
)

# Windows PowerShell 5.1 turns any stderr line of a native tool (ssh prints "Warning: Permanently
# added ..." there) into a terminating error under Stop. Run native tools with Continue and judge
# them by $LASTEXITCODE.
function Invoke-Native([scriptblock] $Block) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { & $Block } finally { $ErrorActionPreference = $prev }
}

function Invoke-Remote([string] $Command) {
    if ($DryRun) { Write-Host "DRY: ssh $($sshOpts -join ' ') $target `"$Command`""; return '' }
    $out = Invoke-Native { & ssh @sshOpts $target $Command }
    if ($LASTEXITCODE -ne 0) { throw "Remote command failed ($LASTEXITCODE): $Command" }
    return $out
}

# Fail early with a clear message when the AWS sign-in has expired.
if (-not $DryRun) {
    Invoke-Native { & aws sts get-caller-identity --profile $AwsProfile --region $Region --output text 2>&1 | Out-Null }
    if ($LASTEXITCODE -ne 0) { throw "AWS profile '$AwsProfile' has no valid credentials. Sign in (aws sso login --profile $AwsProfile) and retry." }
}

$remoteFile = "$RemoteDir/$Name"
$remoteSha = Invoke-Remote "sudo sha256sum '$remoteFile' 2>/dev/null | cut -d' ' -f1 || true"
if (-not $DryRun -and ("$remoteSha".Trim() -eq $localSha)) {
    Write-Host "Already on the EC2 with the same SHA-256: $remoteFile. Nothing to do."
    return
}

# Free space: need the bundle once in the home dir (mv keeps it on the same disk when /home and /opt share /).
$needMb = [math]::Ceiling((Get-Item $BundlePath).Length / 1MB) + 200
$freeMb = Invoke-Remote "df -Pm ~ | awk 'NR==2 {print `$4}'"
if (-not $DryRun -and [int]"$freeMb".Trim() -lt $needMb) { throw "Only $freeMb MB free in ~$User on the EC2; need $needMb MB." }

Invoke-Remote 'mkdir -p ~/skillsense-upload && chmod 0700 ~/skillsense-upload' | Out-Null

Write-Host "Uploading through the EICE tunnel..."
if ($DryRun) {
    Write-Host "DRY: scp $($sshOpts -join ' ') `"$BundlePath`" `"$shaPath`" ${target}:skillsense-upload/"
}
else {
    Invoke-Native { & scp @sshOpts $BundlePath $shaPath "${target}:skillsense-upload/" }
    if ($LASTEXITCODE -ne 0) { throw "scp failed ($LASTEXITCODE). Re-run: the remote check skips nothing until the file is complete." }
}

$finish = @(
    'set -e',
    'cd ~/skillsense-upload',
    "sha256sum -c '$Name.sha256'",
    "sudo install -d -m 0755 -o root -g root '$RemoteDir'",
    "sudo mv -f '$Name' '$Name.sha256' '$RemoteDir/'",
    "sudo chown root:root '$remoteFile' '$remoteFile.sha256'",
    "sudo chmod 0644 '$remoteFile' '$remoteFile.sha256'",
    "if command -v restorecon >/dev/null; then sudo restorecon -F '$remoteFile' '$remoteFile.sha256'; fi",
    "ls -l '$RemoteDir/'"
) -join ' && '
Invoke-Remote $finish | ForEach-Object { Write-Host $_ }

Write-Host "Done. On the EC2: $remoteFile"
Write-Host "Next: docs\runbooks\first-install.md (first time) or docs\runbooks\upgrade.md."
