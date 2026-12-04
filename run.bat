@echo off
rem Chay server ngay tren Windows: nhap dup, hoac chay "run.bat -OpenLogin -Port 3200".
rem Cac tuy chon chinh la tham so cua run.ps1 (Get-Help .\run.ps1 -Detailed).
rem Comment trong .bat khong duoc in ra nen de khong dau cho an toan voi moi codepage.
setlocal
rem Chuyen console sang UTF-8 de chu tieng Viet cua run.ps1 hien dung, roi tra lai codepage cu.
for /f "tokens=2 delims=:." %%p in ('chcp') do set "OLDCP=%%p"
>nul chcp 65001
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0run.ps1" %*
set "CODE=%ERRORLEVEL%"
if defined OLDCP >nul chcp %OLDCP%
if not "%CODE%"=="0" pause
exit /b %CODE%
