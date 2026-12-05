@echo off
setlocal
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 or newer is required.
  pause
  exit /b 1
)
node "%~dp0scripts\start-local.mjs" %*
if errorlevel 1 pause
