<#
.SYNOPSIS
  Zero-to-local-run for Windows (Windows PowerShell 5.1 or PowerShell 7).
.DESCRIPTION
  Finds Node.js >= 20 (or downloads a portable copy into .runtime\), installs the
  npm packages, then starts the game server on JSON storage in .local\.
  Double-click run.bat, or run: powershell -ExecutionPolicy Bypass -File run.ps1 [options]
.EXAMPLE
  .\run.bat -OpenLogin -Port 3200
#>
[CmdletBinding()]
param(
  [int]$Port = 3100,          # HTTP port
  [switch]$OpenLogin,         # Name-only dev login at /choi/ (no account or password)
  [switch]$NoBrowser,         # Don't open a browser
  [switch]$Reset,             # Delete the local game data (.local\state.json) first
  [switch]$Test,              # Run the test suite instead of the server
  [switch]$PortableNode,      # Use a downloaded Node.js even if one is installed
  [int]$NodeMajor = 24        # Node.js major version to download
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is very slow with the progress bar on 5.1
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Root    = $PSScriptRoot
$App     = Join-Path $Root 'mongchiton-runtime'
$Runtime = Join-Path $Root '.runtime'
$Data    = Join-Path $Root '.local'
$NodeDir = Join-Path $Runtime 'node'

function Write-Step([string]$Message) { Write-Host "[vlcm] $Message" -ForegroundColor Cyan }
function Stop-Run([string]$Message) { Write-Host "[vlcm] $Message" -ForegroundColor Red; exit 1 }

function Test-NodeOk([string]$Exe) {
  if (-not $Exe) { return $false }
  try {
    & $Exe -e "process.exit(+process.versions.node.split('.')[0] >= 20 ? 0 : 1)" | Out-Null
    return ($LASTEXITCODE -eq 0)
  } catch { return $false }
}

function Install-PortableNode {
  $cpu = $env:PROCESSOR_ARCHITEW6432
  if (-not $cpu) { $cpu = $env:PROCESSOR_ARCHITECTURE }
  switch ($cpu) {
    'AMD64' { $arch = 'x64' }
    'ARM64' { $arch = 'arm64' }
    default { Stop-Run "Unsupported CPU: $cpu. Install Node.js >= 20 from https://nodejs.org and re-run." }
  }
  $base = "https://nodejs.org/dist/latest-v$NodeMajor.x"
  $tmp = Join-Path $Runtime '.download'
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  New-Item -ItemType Directory -Force $tmp | Out-Null

  Write-Step "Downloading Node.js $NodeMajor.x (win-$arch) into .runtime\ ..."
  $sumsFile = Join-Path $tmp 'SHASUMS256.txt'
  Invoke-WebRequest "$base/SHASUMS256.txt" -OutFile $sumsFile -UseBasicParsing
  $pattern = "^([0-9a-f]{64})\s+(node-v[\d.]+-win-$arch\.zip)$"
  $line = Get-Content $sumsFile | Where-Object { $_ -match $pattern } | Select-Object -First 1
  if (-not $line) { Stop-Run "No Node.js $NodeMajor.x build for win-$arch." }
  $null = $line -match $pattern
  $expected = $Matches[1]; $file = $Matches[2]

  $zip = Join-Path $tmp $file
  Invoke-WebRequest "$base/$file" -OutFile $zip -UseBasicParsing
  if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $expected) { Stop-Run "Checksum mismatch for $file. Download aborted." }

  Write-Step 'Extracting ...'
  $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (Test-Path $tar) {
    & $tar -xf $zip -C $tmp
    if ($LASTEXITCODE -ne 0) { Stop-Run 'Extracting Node.js failed.' }
  } else {
    Expand-Archive $zip -DestinationPath $tmp -Force
  }
  if (Test-Path $NodeDir) { Remove-Item $NodeDir -Recurse -Force }
  Move-Item (Join-Path $tmp ($file -replace '\.zip$', '')) $NodeDir
  Remove-Item $tmp -Recurse -Force
}

if (-not (Test-Path $App)) { Stop-Run "Missing $App. Keep run.ps1 in the repository root." }

# 1. Node.js
$systemNode = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $PortableNode -and $systemNode -and (Test-NodeOk $systemNode.Source)) {
  $node = $systemNode.Source
  $npm = Join-Path (Split-Path $node) 'npm.cmd'
  if (-not (Test-Path $npm)) { $npm = 'npm.cmd' }
} else {
  if (-not (Test-NodeOk (Join-Path $NodeDir 'node.exe'))) { Install-PortableNode }
  $node = Join-Path $NodeDir 'node.exe'
  $npm = Join-Path $NodeDir 'npm.cmd'
  $env:Path = "$NodeDir;$env:Path"
  if (-not (Test-NodeOk $node)) { Stop-Run 'The downloaded Node.js does not run.' }
}
Write-Step "Node.js $(& $node -v) ($node)"

# 2. npm packages (re-installed only when package-lock.json changes)
Set-Location $App
$lockHash = (Get-FileHash (Join-Path $App 'package-lock.json') -Algorithm SHA256).Hash
$stamp = Join-Path $App 'node_modules\.vlcm-lock-hash'
if (-not (Test-Path $stamp) -or ((Get-Content $stamp -Raw).Trim() -ne $lockHash)) {
  Write-Step 'Installing npm packages ...'
  $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1'
  & $npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Stop-Run 'npm ci failed.' }
  Set-Content -Path $stamp -Value $lockHash -Encoding ascii
}

if ($Test) {
  Write-Step 'Running tests ...'
  & $npm test
  exit $LASTEXITCODE
}

# 3. Local storage and environment (never the production MySQL/Redis)
New-Item -ItemType Directory -Force $Data | Out-Null
$stateFile = Join-Path $Data 'state.json'
if ($Reset) {
  Remove-Item $stateFile, "$stateFile.tmp" -Force -ErrorAction SilentlyContinue
  Write-Step 'Local game data deleted.'
}
$env:PORT = "$Port"
$env:STATE_FILE = $stateFile
$env:MYSQL_URL = ''     # an empty value removes the variable
$env:REDIS_URL = ''
if ($OpenLogin) { $env:OPEN_LOGIN = '1'; $url = "http://localhost:$Port/choi/" }
else { $env:OPEN_LOGIN = ''; $url = "http://localhost:$Port/" }
# Admin panel token: generated once into .local\admin-token unless ADMIN_TOKEN is already set.
if (-not $env:ADMIN_TOKEN) {
  $tokenFile = Join-Path $Data 'admin-token'
  if (-not (Test-Path $tokenFile) -or -not (Get-Content $tokenFile -Raw)) {
    $bytes = New-Object byte[] 24
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    Set-Content -Path $tokenFile -Value (($bytes | ForEach-Object { $_.ToString('x2') }) -join '') -NoNewline -Encoding ascii
  }
  $env:ADMIN_TOKEN = (Get-Content $tokenFile -Raw).Trim()
}
$env:ADMIN_REMOTE = ''

& $node -e "const s=require('net').createServer();s.once('error',()=>process.exit(1));s.listen(+process.argv[1],'127.0.0.1',()=>s.close())" $Port
if ($LASTEXITCODE -ne 0) { Stop-Run "Port $Port is in use. Choose another: run.bat -Port 3200" }

# 4. Run
Write-Step "Data:     $stateFile"
if ($OpenLogin) {
  Write-Step "Game:     $url  (type any account name)"
} else {
  Write-Step "Register: http://localhost:$Port/dang-ky/"
  Write-Step "Login:    $url"
}
Write-Step "Admin:    http://localhost:$Port/admin/  (token: $($env:ADMIN_TOKEN))"
Write-Step 'Stop with Ctrl+C.'

if (-not $NoBrowser) {
  # Open the browser once /healthz answers.
  Start-Job -ArgumentList $Port, $url -ScriptBlock {
    param($p, $u)
    for ($i = 0; $i -lt 60; $i++) {
      try {
        $r = Invoke-WebRequest "http://127.0.0.1:$p/healthz" -UseBasicParsing -TimeoutSec 2
        if ($r.StatusCode -eq 200) { Start-Process $u; return }
      } catch {}
      Start-Sleep -Milliseconds 500
    }
  } | Out-Null
}

try {
  & $node server/index.cjs
  $code = $LASTEXITCODE
} finally {
  Get-Job | Remove-Job -Force -ErrorAction SilentlyContinue
}
exit $code
