@echo off
rem xdesk-remote one-click installer for Windows (double-click to run).
rem ASCII-only file to avoid encoding issues on non-UTF8 Windows code pages.
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found in PATH. Please install Node.js 18+ from https://nodejs.org/ and rerun.
  pause
  exit /b 1
)

node scripts/setup.mjs --start
echo.
pause
