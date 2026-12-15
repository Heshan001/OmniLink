@echo off
cd /d "%~dp0"
if not exist "build\Bridge.exe" (
  powershell.exe -NoProfile -File ".\windows\build.ps1"
  if errorlevel 1 goto fail
)
if exist "runtime\node.exe" (
  "runtime\node.exe" server.mjs --host
) else (
  node server.mjs --host
)
if not errorlevel 1 exit /b
:fail
echo OmniLink needs Windows 10/11, .NET Framework 4.8 and Node 22 or newer.
pause
