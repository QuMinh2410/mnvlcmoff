<#
.SYNOPSIS
  Chạy server ngay trên Windows (Windows PowerShell 5.1 hoặc PowerShell 7).
.DESCRIPTION
  Tìm Node.js >= 20 (hoặc tải bản gọn vào .runtime\), cài gói npm, rồi khởi động
  server với dữ liệu JSON trong .local\.
  Nhấp đúp run.bat, hoặc chạy: powershell -ExecutionPolicy Bypass -File run.ps1 [tuỳ chọn]
.EXAMPLE
  .\run.bat -OpenLogin -Port 3200
#>
[CmdletBinding()]
param(
  [int]$Port = 3100,          # Cổng HTTP
  [switch]$OpenLogin,         # Vào thẳng bằng tên ở /choi/ (khỏi tài khoản, khỏi mật khẩu)
  [switch]$NoBrowser,         # Không tự mở trình duyệt
  [switch]$Reset,             # Xoá dữ liệu game local (.local\state.json) trước
  [switch]$Test,              # Chạy bộ test thay vì chạy server
  [switch]$PortableNode,      # Dùng Node.js tải về kể cả khi máy đã có sẵn
  [switch]$Offline,           # Không tải gì từ CDN gốc: file thiếu trả 404 (OFFLINE=1)
  [int]$NodeMajor = 24        # Phiên bản Node.js sẽ tải
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8   # tiếng Việt hiện đúng dù codepage không phải UTF-8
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
    default { Stop-Run "CPU không hỗ trợ: $cpu. Hãy cài Node.js >= 20 từ https://nodejs.org rồi chạy lại." }
  }
  $base = "https://nodejs.org/dist/latest-v$NodeMajor.x"
  $tmp = Join-Path $Runtime '.download'
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  New-Item -ItemType Directory -Force $tmp | Out-Null

  Write-Step "Đang tải Node.js $NodeMajor.x (win-$arch) vào .runtime\ ..."
  $sumsFile = Join-Path $tmp 'SHASUMS256.txt'
  Invoke-WebRequest "$base/SHASUMS256.txt" -OutFile $sumsFile -UseBasicParsing
  $pattern = "^([0-9a-f]{64})\s+(node-v[\d.]+-win-$arch\.zip)$"
  $line = Get-Content $sumsFile | Where-Object { $_ -match $pattern } | Select-Object -First 1
  if (-not $line) { Stop-Run "Không có bản Node.js $NodeMajor.x cho win-$arch." }
  $null = $line -match $pattern
  $expected = $Matches[1]; $file = $Matches[2]

  $zip = Join-Path $tmp $file
  Invoke-WebRequest "$base/$file" -OutFile $zip -UseBasicParsing
  if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $expected) { Stop-Run "Sai mã kiểm tra của $file. Đã huỷ tải." }

  Write-Step 'Đang giải nén ...'
  $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (Test-Path $tar) {
    & $tar -xf $zip -C $tmp
    if ($LASTEXITCODE -ne 0) { Stop-Run 'Giải nén Node.js thất bại.' }
  } else {
    Expand-Archive $zip -DestinationPath $tmp -Force
  }
  if (Test-Path $NodeDir) { Remove-Item $NodeDir -Recurse -Force }
  Move-Item (Join-Path $tmp ($file -replace '\.zip$', '')) $NodeDir
  Remove-Item $tmp -Recurse -Force
}

if ($Port -lt 1 -or $Port -gt 65535) { Stop-Run "Cổng phải nằm trong khoảng 1–65535: $Port" }
if (-not (Test-Path $App)) { Stop-Run "Không thấy $App. Hãy để run.ps1 ở thư mục gốc của repo." }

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
  if (-not (Test-NodeOk $node)) { Stop-Run 'Bản Node.js vừa tải không chạy được.' }
}
Write-Step "Node.js $(& $node -v) ($node)"

# 2. Gói npm (chỉ cài lại khi package-lock.json đổi)
Set-Location $App
$lockHash = (Get-FileHash (Join-Path $App 'package-lock.json') -Algorithm SHA256).Hash
$stamp = Join-Path $App 'node_modules\.vlcm-lock-hash'
if (-not (Test-Path $stamp) -or ((Get-Content $stamp -Raw).Trim() -ne $lockHash)) {
  Write-Step 'Đang cài gói npm ...'
  $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1'
  & $npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Stop-Run 'Cài gói npm (npm ci) thất bại.' }
  Set-Content -Path $stamp -Value $lockHash -Encoding ascii
}

if ($Test) {
  Write-Step 'Đang chạy test ...'
  & $npm test
  exit $LASTEXITCODE
}

# 3. Lưu trữ và môi trường local (tuyệt đối không đụng MySQL/Redis production)
New-Item -ItemType Directory -Force $Data | Out-Null
$stateFile = Join-Path $Data 'state.json'
if ($Reset) {
  Remove-Item $stateFile, "$stateFile.tmp" -Force -ErrorAction SilentlyContinue
  Write-Step 'Đã xoá dữ liệu game local.'
}
$env:PORT = "$Port"
$env:STATE_FILE = $stateFile
$env:MYSQL_URL = ''     # an empty value removes the variable
$env:REDIS_URL = ''
if ($OpenLogin) { $env:OPEN_LOGIN = '1'; $url = "http://localhost:$Port/choi/" }
else { $env:OPEN_LOGIN = ''; $url = "http://localhost:$Port/" }
# Trang quản trị không cần mã: server chỉ nghe trên 127.0.0.1 và chỉ nhận trang từ chính máy này.
$env:ADMIN_LOCAL = '1'
if ($Offline) { $env:OFFLINE = '1' } else { $env:OFFLINE = '' }
$env:ADMIN_REMOTE = ''

& $node -e "const s=require('net').createServer();s.once('error',()=>process.exit(1));s.listen(+process.argv[1],'127.0.0.1',()=>s.close())" $Port
if ($LASTEXITCODE -ne 0) { Stop-Run "Cổng $Port đang bị chiếm. Hãy chọn cổng khác: run.bat -Port 3200" }

# 4. Khởi động
Write-Step "Dữ liệu:   $stateFile"
if ($OpenLogin) {
  Write-Step "Vào game:  $url  (gõ tên tài khoản bất kỳ)"
} else {
  Write-Step "Đăng ký:   http://localhost:$Port/dang-ky/"
  Write-Step "Đăng nhập: $url"
}
Write-Step "Quản trị:  http://localhost:$Port/admin/  (không cần mã trên máy này)"
Write-Step 'Nhấn Ctrl+C để dừng.'

if (-not $NoBrowser) {
  # Mở trình duyệt khi /healthz đã trả lời.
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
