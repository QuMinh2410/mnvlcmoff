@echo off
rem Zero-to-local-run for Windows: double-click, or run "run.bat -OpenLogin -Port 3200".
rem Options are the parameters of run.ps1 (Get-Help .\run.ps1 -Detailed).
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0run.ps1" %*
set "CODE=%ERRORLEVEL%"
if not "%CODE%"=="0" pause
exit /b %CODE%
